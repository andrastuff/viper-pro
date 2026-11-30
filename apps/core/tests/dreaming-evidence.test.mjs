import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { test } from "node:test";
import pg from "pg";
import Fastify from "fastify";
import { createDatabasePool, createUserMemory, engineTransactionStores, migrateDatabase, parseId, parseMessage, scopeFromAuthenticatedIdentity } from "viper-engine";
import { openProDatabase, proTransaction } from "../src/runtime/database.ts";
import { migrateProDatabase } from "../src/workspace/schema.ts";
import { WorkspaceStore } from "../src/workspace/store.ts";
import { DreamingEvidenceStore } from "../src/dreaming/evidence.ts";
import { collectInstallationAudit } from "../src/dreaming/audit.ts";
import { privateDreamingKey } from "../src/dreaming/access.ts";
import { defaultDreamingSettings } from "../src/dreaming/contracts.ts";
import { createPersonalDreamRunner } from "../src/dreaming/personal-runner.ts";
import { acceptDreamingProposal, insertPendingProposals, readDreamingProposals, readProposalEvidence, rejectDreamingProposal } from "../src/dreaming/proposal-store.ts";
import { ProjectMemoryStore } from "../src/memory/store.ts";
import { tickDreaming } from "../src/dreaming/scheduler.ts";
import { DreamingStore } from "../src/dreaming/store.ts";
import { registerDreamingRoutes } from "../src/dreaming/routes.ts";

const now = Date.parse("2026-11-28T02:30:00.000Z");
const scope = tenant => scopeFromAuthenticatedIdentity({
  appId: parseId("app", "viper-pro"), actorId: parseId("actor", "fixture"), tenantId: parseId("tenant", tenant),
});
const message = (role, text) => parseMessage({ id: parseId("message", randomUUID()), role, content: [{ type: "text", text }] });

async function newChat(db, dialect, identity, id, messages) {
  const conversation = parseId("conversation", id);
  await proTransaction(db, async tx => {
    const stores = engineTransactionStores(tx, dialect);
    const created = await stores.conversations.create(identity, { id: conversation, title: id, at: now });
    assert.equal(created.ok, true);
    const runId = parseId("run", `run-${randomUUID()}`);
    const run = await stores.runs.create(identity, { id: runId, conversationId: conversation, at: now,
      events: [{ eventId: parseId("run_event", randomUUID()), type: "run.queued", occurredAt: now, payload: {} }] });
    assert.equal(run.ok, true);
    const appended = await stores.messages.append(identity, conversation, { expectedRevision: created.value.revision, at: now, messages, runId });
    assert.equal(appended.ok, true, appended.error?.message);
  });
  return conversation;
}

async function appendMessage(db, dialect, identity, id, value) {
  await proTransaction(db, async tx => {
    const stores = engineTransactionStores(tx, dialect);
    const current = await stores.control.lockConversation(identity, id);
    assert.equal(current.ok, true);
    const appended = await stores.messages.append(identity, id, { expectedRevision: current.value.revision, at: now, messages: [value] });
    assert.equal(appended.ok, true);
  });
}

async function verifyEvidence(db, dialect) {
  await migrateDatabase(db);
  await migrateProDatabase(db);
  await migrateProDatabase(db);
  const a = scope("tenant-a"), b = scope("tenant-b");
  const workspaces = new WorkspaceStore(db);
  const owner = { scope: a, workspaceId: (await workspaces.personal(a)).id };
  const other = { scope: b, workspaceId: (await workspaces.personal(b)).id };
  const evidence = new DreamingEvidenceStore(db, () => now);

  const chat = await newChat(db, dialect, a, "selected", [
    message("user", "Gunakan typecheck sebelum PR. vps_fixtureDoNotExpose123 token=secret123"),
    message("assistant", "Assistant output must not be promoted into memory."),
  ]);
  const ignored = await newChat(db, dialect, a, "unselected", [message("user", "Not opted in")]);
  const foreign = await newChat(db, dialect, b, "foreign", [message("user", "Other tenant private data")]);
  assert.deepEqual(await evidence.snapshots(owner, null, 5), []);
  assert.equal(await evidence.grant(owner, foreign), false);
  assert.equal(await evidence.grant({ ...owner, workspaceId: other.workspaceId }, chat), false);
  assert.equal(await evidence.grant(owner, chat), true);

  const [first] = await evidence.snapshots(owner, null, 5);
  assert.equal(first.conversationId, chat);
  assert.notEqual(first.conversationId, ignored);
  assert.equal(await evidence.read(other, first), null);
  await appendMessage(db, dialect, a, chat, message("user", "This arrived after the source snapshot."));
  const page = await evidence.read(owner, first);
  assert.equal(page.items.length, 1);
  assert.match(page.items[0].text, /typecheck/);
  assert.match(page.items[0].text, /\[REDACTED\]/);
  assert.doesNotMatch(page.items[0].text, /fixtureDoNotExpose|secret123/);
  assert.equal(page.nextPosition, first.throughPosition);
  assert.equal(await evidence.advance(owner, first, page.nextPosition), true);
  assert.equal(await evidence.advance(owner, first, page.nextPosition), false);

  const [second] = await evidence.snapshots(owner, null, 5);
  assert.equal((await evidence.read(owner, second)).items[0].text, "This arrived after the source snapshot.");
  assert.equal(await evidence.grant(owner, chat), true, "retrying opt-in retains the watermark");
  assert.equal((await evidence.snapshots(owner, null, 5))[0].afterPosition, first.throughPosition);
  await evidence.revoke(owner, chat);
  assert.equal(await evidence.read(owner, second), null);
  assert.equal(await evidence.grant(owner, chat), true);
  assert.equal(await evidence.advance(owner, second, second.throughPosition), false, "old grant cannot affect re-opt-in");

  const [revived] = await evidence.snapshots(owner, null, 5);
  const deleted = dialect === "sqlite" ? "deleted_at_ms" : "deleted_at";
  await db.query(`UPDATE viper_engine.conversations SET ${deleted}=$2 WHERE id=$1`, [chat, dialect === "sqlite" ? now : new Date(now)]);
  assert.equal(await evidence.read(owner, revived), null);
  assert.equal(await evidence.advance(owner, revived, revived.throughPosition), false);
  assert.deepEqual(await evidence.snapshots(owner, null, 5), []);

  const large = await newChat(db, dialect, a, "oversize", Array.from({ length: 20 }, (_, i) => message("user", `${i}:${"x".repeat(1990)}`)));
  assert.equal(await evidence.grant(owner, large), true);
  const [largeSource] = await evidence.snapshots(owner, null, 5);
  const capped = await evidence.read(owner, largeSource);
  assert.equal(capped.hasMore, true);
  assert.ok(capped.nextPosition < largeSource.throughPosition, "byte cap never advances past unread evidence");
  assert.equal(await evidence.advance(owner, largeSource, capped.nextPosition), true);
  const [remaining] = await evidence.snapshots(owner, null, 5);
  assert.match((await evidence.read(owner, remaining)).items[0].text, new RegExp(`^${capped.nextPosition}:`));
}

async function verifyProposals(db, dialect) {
  let at = now;
  const a = scope("tenant-proposals"), b = scope("tenant-foreign-proposals");
  const workspaces = new WorkspaceStore(db);
  const audit = await collectInstallationAudit(db, "viper-pro", at, "fixture");
  assert.equal(audit.findings.length, 5);
  assert.equal(audit.version, "fixture");
  assert.ok(audit.findings.every(finding => finding.count <= finding.total));
  const owner = { scope: a, workspaceId: (await workspaces.personal(a)).id };
  const other = { scope: b, workspaceId: (await workspaces.personal(b)).id };
  const evidence = new DreamingEvidenceStore(db, () => at);
  const store = new DreamingStore(db, () => at);
  const key = privateDreamingKey(owner);
  const model = { provider: "ollama", model: "local" };
  const settings = await store.saveSettings(key, { ...defaultDreamingSettings("personal", "UTC"), enabled: true, model, maxTokensPerRun: 2000 });
  const phrase = "Gunakan typecheck sebelum mengirim pull request.";
  const add = async id => {
    const chat = await newChat(db, dialect, a, id, [message("user", phrase)]);
    assert.equal(await evidence.grant(owner, chat), true);
    return chat;
  };
  const next = () => { at += 86_400_000; };
  const latest = async () => (await store.runs(key, 1)).items[0];
  const read = (id, target = owner) => readDreamingProposals(db, evidence, target, id);
  const run = extract => {
    const runner = createPersonalDreamRunner(evidence, extract, () => at);
    return tickDreaming({ store, now: () => at, readFacts: async () => ({
      settings, access: { ...owner, canReadWorkspace: true, operator: false },
      consent: { ...model, backgroundAllowed: true, hardOutputLimit: true },
      activity: { foregroundActive: false, lastForegroundAt: null },
    }), run: work => runner(a, owner.workspaceId, work) });
  };
  const draft = (rows, summary = phrase) => ({ drafts: [{ kind: "preference", summary,
    citations: rows.map(row => ({ id: row.id, excerpt: phrase })), rationale: "Preferensi muncul pada dua obrolan." }], tokens: 200 });

  const noCall = () => assert.fail("extractor should not receive a request");
  assert.equal(await run(noCall), "completed");
  assert.equal((await store.digest(key, (await latest()).id)).modelCalls, 0);
  next();
  await add("proposal-a"); await add("proposal-b");
  assert.equal(await run(({ evidence: rows, maxTokens, provider, model: pinned }) => {
    assert.deepEqual([provider, pinned, maxTokens], ["ollama", "local", 2000]);
    assert.equal(rows[0].text, phrase);
    assert.equal(rows[1].sameTextAs, rows[0].id);
    return draft(rows);
  }), "completed");
  const first = await latest();
  const [saved] = await read(first.id);
  assert.equal(saved.candidate.state, "pending");
  assert.equal(saved.candidate.evidence.length, 2);
  assert.deepEqual((await store.digest(key, first.id)).candidateIds, [saved.candidate.id]);
  assert.deepEqual(await read(first.id, other), []);
  await verifyProposalApi(db, evidence, store, owner, other, first.id, saved, read);
  const grants = (await evidence.snapshots(owner, null, 10)).map(({ conversationId, grantId }) => ({ conversationId, grantId }));
  const duplicate = { ...saved, candidate: { ...saved.candidate, id: randomUUID(), state: "pending" }, grants };
  assert.deepEqual(await proTransaction(db, tx => insertPendingProposals(tx, owner, [duplicate])), [],
    "rejected suggestion with identical evidence is suppressed");
  assert.deepEqual(await evidence.snapshots(owner, null, 10, true), []);

  next();
  await add("proposal-c"); await add("proposal-d");
  const before = await evidence.snapshots(owner, null, 10, true);
  assert.equal(await run(({ evidence: rows }) => draft([...rows, { id: "invented" }])), "failed");
  assert.equal((await latest()).reason, "invalid_output");
  assert.deepEqual(await evidence.snapshots(owner, null, 10, true), before);
  next();
  assert.equal(await run(({ evidence: rows }) => draft(rows.slice(0, 1))), "failed");
  assert.equal((await latest()).reason, "invalid_output", "inferred preferences need evidence from distinct conversations");
  next();
  assert.equal(await run(({ evidence: rows }) => ({ ...draft(rows), tokens: 2001 })), "failed");
  assert.equal((await latest()).reason, "budget_exhausted");
  assert.deepEqual(await evidence.snapshots(owner, null, 10, true), before);
  next();
  assert.equal(await run(({ evidence: rows }) => draft(rows, phrase.toUpperCase())), "completed");
  const replayRun = await latest(), replayed = await read(replayRun.id);
  assert.equal(replayed.length, 1, "new evidence can reopen a previously rejected suggestion");
  assert.deepEqual((await store.digest(key, replayRun.id)).candidateIds, [replayed[0].candidate.id]);
  assert.equal((await read(first.id))[0].candidate.state, "rejected", "the original decision remains available");

  next();
  const stillAllowed = await add("proposal-e"), revoked = await add("proposal-f");
  assert.equal(await run(async ({ evidence: rows }) => {
    await evidence.revoke(owner, revoked);
    return draft(rows, "Preferensi baru yang belum ditinjau");
  }), "yielded");
  const interrupted = await latest();
  assert.equal(await store.digest(key, interrupted.id), null);
  assert.deepEqual(await read(interrupted.id), []);
  const [unadvanced] = await evidence.snapshots(owner, null, 10, true);
  assert.equal(unadvanced.conversationId, stillAllowed);
  assert.equal(unadvanced.afterPosition, 0, "advance of the first source rolls back when a second grant is revoked");
  assert.equal(await run(noCall), "failed", "recovery must not replay a reserved model call");
  assert.equal((await latest()).reason, "budget_exhausted");
  await evidence.revoke(owner, "proposal-a");
  assert.deepEqual(await read(first.id), [], "published proposals with revoked evidence are hidden");
  assert.equal(await readProposalEvidence(db, evidence, owner, first.id, saved.candidate.id), null);

  next();
  assert.equal(await run(({ evidence: rows }) => ({ drafts: [{ kind: "fact", summary: "Proyek menjalankan typecheck.",
    citations: [{ id: rows[0].id, excerpt: phrase }], rationale: "Dinyatakan pengguna." }], tokens: 100 })), "completed");
  const factRun = await latest(), [fact] = await read(factRun.id);
  const accept = (target, revision = 0, title = "Pemeriksaan proyek") =>
    acceptDreamingProposal(db, evidence, target, factRun.id, fact.candidate.id, revision, "demo", title, () => at);
  assert.equal(await accept(other), null);
  assert.equal(await accept(owner, 5), null);
  const memory = new ProjectMemoryStore(db, owner.workspaceId);
  await memory.save(a, { project: "demo", kind: "fact", title: "Pemeriksaan proyek", body: "Sudah ada" });
  assert.equal(await accept(owner), null, "existing memory is not overwritten");
  assert.equal((await read(factRun.id))[0].candidate.state, "pending");
  const accepted = await verifyAcceptApi(db, evidence, store, owner, other, factRun.id, fact);
  assert.equal(accepted.candidate.state, "accepted");
  assert.equal(accepted.review.actorId, a.actorId);
  assert.equal((await memory.read(accepted.review.memoryId)).body, "Proyek menjalankan typecheck.");
  assert.equal(await accept(owner, 0, "Lain"), null);

  next();
  const later = await add("proposal-z");
  assert.equal(await run(({ evidence: rows }) => ({ drafts: [{ kind: "lesson", summary: "Selalu gunakan typecheck.",
    citations: [{ id: rows[0].id, excerpt: phrase }], rationale: "Dinyatakan pengguna." }], tokens: 100 })), "completed");
  const revokedRun = await latest(), [revokedProposal] = await read(revokedRun.id);
  await evidence.revoke(owner, later);
  assert.equal(await acceptDreamingProposal(db, evidence, owner, revokedRun.id, revokedProposal.candidate.id,
    0, "demo", "Sumber dicabut"), null);

  next();
  await add("preference-x"); await add("preference-y");
  assert.equal(await run(({ evidence: rows }) => draft(rows, "Saya memilih pemeriksaan typecheck sebelum PR.")), "completed");
  const preferenceRun = await latest(), [preference] = await read(preferenceRun.id);
  const acceptedPreference = await verifyAcceptApi(db, evidence, store, owner, other, preferenceRun.id, preference, true);
  assert.equal(acceptedPreference.candidate.state, "accepted");
  const ownNotes = await createUserMemory(db).list(a);
  const otherNotes = await createUserMemory(db).list(b);
  assert.ok(JSON.stringify(ownNotes).includes("Saya memilih pemeriksaan typecheck sebelum PR."));
  assert.ok(!JSON.stringify(otherNotes).includes("Saya memilih pemeriksaan typecheck sebelum PR."));
  assert.equal(await acceptDreamingProposal(db, evidence, owner, preferenceRun.id, preference.candidate.id, 0), null);

  next();
  await add("duplicate-project");
  assert.equal(await run(({ evidence: rows }) => ({ drafts: [{ kind: "fact", summary: "Proyek menjalankan typecheck.",
    citations: [{ id: rows[0].id, excerpt: phrase }], rationale: "Dinyatakan pengguna." }], tokens: 100 })), "completed");
  const duplicateRun = await latest(), [duplicateFlag] = await read(duplicateRun.id);
  assert.equal(duplicateFlag.candidate.action, "flag_duplicate");
  assert.equal(duplicateFlag.candidate.relatedMemory.id, accepted.review.memoryId);
  assert.equal(await acceptDreamingProposal(db, evidence, owner, duplicateRun.id, duplicateFlag.candidate.id, 0, "demo", "Lain"), null);
  next();
  await add("flag-a"); await add("flag-b");
  assert.equal(await run(({ evidence: rows }) => ({ drafts: [{ kind: "decision", action: "flag_conflict",
    summary: "Keputusan perlu ditinjau.", rationale: "Ada perbedaan.", citations: rows.map(row => ({ id: row.id, excerpt: phrase })) }], tokens: 100 })), "completed");
  const flagRun = await latest(), [flag] = await read(flagRun.id);
  assert.equal(await rejectDreamingProposal(db, evidence, other, flagRun.id, flag.candidate.id, 0, "", () => at, "acknowledged"), null);
  const acknowledged = await rejectDreamingProposal(db, evidence, owner, flagRun.id, flag.candidate.id, 0, "", () => at, "acknowledged");
  assert.equal(acknowledged.review.decision, "acknowledged");
  assert.equal(acknowledged.review.memoryId, undefined, "acknowledging a flag does not write active memory");
  assert.equal(await rejectDreamingProposal(db, evidence, owner, flagRun.id, flag.candidate.id, 0, "", () => at, "acknowledged"), null);
}

async function verifyAcceptApi(db, evidence, store, owner, other, runId, proposal, preference = false) {
  const app = Fastify();
  registerDreamingRoutes(app, { store, timezone: "UTC", consent: async () => undefined,
    identify: async request => ({ "Bearer fixture": owner.scope, "Bearer foreign": other.scope })[request.headers.authorization] ?? null,
    access: async (scope, workspaceId) => ({ scope, workspaceId, operator: false,
      canReadWorkspace: workspaceId === (scope.tenantId === owner.scope.tenantId ? owner.workspaceId : other.workspaceId) }),
    accept: (target, run, id, revision, project, title) =>
      acceptDreamingProposal(db, evidence, target, run, id, revision, project, title, () => now),
  });
  const url = `/api/pro/dreaming/runs/${owner.workspaceId}/${runId}/proposals/${proposal.candidate.id}/accept`;
  const request = (token, payload) => app.inject({ method: "POST", url, headers: { authorization: `Bearer ${token}` }, payload });
  try {
    assert.equal((await request("foreign", { revision: 0, project: "demo", title: "Kebiasaan typecheck" })).statusCode, 404);
    assert.equal((await request("fixture", { revision: 0, project: "../bad", title: "Kebiasaan typecheck" })).statusCode, 400);
    const payload = preference ? { revision: 0 } : { revision: 0, project: "demo", title: "Kebiasaan typecheck" };
    const result = await request("fixture", payload);
    assert.equal(result.statusCode, 200, result.body);
    assert.equal((await request("fixture", { revision: 0, project: "demo", title: "Ulang" })).statusCode, 409);
    return result.json().proposal;
  } finally { await app.close(); }
}

async function verifyProposalApi(db, evidence, store, owner, other, id, proposal, read) {
  const app = Fastify();
  registerDreamingRoutes(app, {
    store, timezone: "UTC", consent: async () => undefined,
    identify: async request => ({ "Bearer fixture": owner.scope, "Bearer foreign": other.scope })[request.headers.authorization] ?? null,
    access: async (scope, workspaceId) => ({ scope, workspaceId, operator: false, canReadWorkspace: workspaceId ===
      (scope.tenantId === owner.scope.tenantId ? owner.workspaceId : other.workspaceId) }),
    proposals: (target, run) => read(run, target),
    reject: (target, run, item, revision, reason) => rejectDreamingProposal(db, evidence, target, run, item, revision, reason, () => now),
    proposalEvidence: (target, run, item) => readProposalEvidence(db, evidence, target, run, item),
  });
  const url = workspaceId => `/api/pro/dreaming/runs/${workspaceId}/${id}/proposals`;
  const get = (workspace, token) => app.inject({ method: "GET", url: url(workspace), headers: { authorization: `Bearer ${token}` } });
  try {
    assert.equal((await get(owner.workspaceId, "anonymous")).statusCode, 401);
    assert.equal((await get(owner.workspaceId, "foreign")).statusCode, 404);
    assert.equal((await get(other.workspaceId, "foreign")).statusCode, 404);
    const response = await get(owner.workspaceId, "fixture");
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["cache-control"], "private, no-store");
    assert.deepEqual(response.json().items, [proposal]);
    const evidenceUrl = `${url(owner.workspaceId)}/${proposal.candidate.id}/evidence`;
    assert.equal((await app.inject({ method: "GET", url: evidenceUrl, headers: { authorization: "Bearer foreign" } })).statusCode, 404);
    const evidenceResponse = await app.inject({ method: "GET", url: evidenceUrl, headers: { authorization: "Bearer fixture" } });
    assert.equal(evidenceResponse.statusCode, 200);
    assert.equal(evidenceResponse.json().items.length, 2);
    assert.equal(evidenceResponse.json().items[0].text, "Gunakan typecheck sebelum mengirim pull request.");
    const rejectUrl = `${url(owner.workspaceId)}/${proposal.candidate.id}/reject`;
    const reject = (token, payload) => app.inject({ method: "POST", url: rejectUrl,
      headers: { authorization: `Bearer ${token}` }, payload });
    assert.equal((await reject("foreign", { revision: 0 })).statusCode, 404);
    assert.equal((await reject("fixture", { revision: -1 })).statusCode, 400);
    const results = await Promise.all([reject("fixture", { revision: 0, reason: "Tidak sesuai" }),
      reject("fixture", { revision: 0, reason: "Duplikat" })]);
    assert.deepEqual(results.map(result => result.statusCode).sort(), [200, 409]);
    const saved = (await get(owner.workspaceId, "fixture")).json().items[0];
    assert.equal(saved.candidate.state, "rejected");
    assert.equal(saved.candidate.revision, 1);
    assert.equal(saved.review.decision, "rejected");
    assert.equal(saved.review.actorId, owner.scope.actorId);
    assert.equal((await reject("fixture", { revision: 1 })).statusCode, 409);
  } finally { await app.close(); }
}

test("SQLite Dreaming evidence and proposal publication enforce grants", async () => {
  const base = path.resolve("artifacts");
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(path.join(base, "dream-evidence-"));
  const db = await openProDatabase({ driver: "sqlite", directory: path.join(root, "db") });
  try { await verifyEvidence(db, "sqlite"); await verifyProposals(db, "sqlite"); }
  finally { await db.end(); await rm(root, { recursive: true, force: true }); }
});

test("PostgreSQL Dreaming evidence and proposals have parity with SQLite", { skip: !process.env.VIPER_DB_HOST }, async () => {
  const name = `viper_dream_ev_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const connection = { host: process.env.VIPER_DB_HOST, port: Number(process.env.VIPER_DB_PORT || 5432),
    user: process.env.VIPER_DB_USER, password: process.env.VIPER_DB_PASSWORD };
  const admin = new pg.Client({ ...connection, database: "postgres" });
  await admin.connect();
  let pool;
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    pool = createDatabasePool({ ...connection, database: name, ssl: false, maxConnections: 4 });
    await verifyEvidence(pool, "postgres");
    await verifyProposals(pool, "postgres");
  } finally { await pool?.end(); await admin.query(`DROP DATABASE IF EXISTS "${name}"`); await admin.end(); }
});
