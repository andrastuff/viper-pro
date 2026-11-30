import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
import { parseAppConfig } from "../src/config/env.ts";
import { openProDatabase } from "../src/runtime/database.ts";
import { AuthStore } from "../src/auth/store.ts";
import { createAntigravityService } from "../src/models/antigravity/service.ts";
import { createAntigravityDreamExtractor } from "../src/dreaming/antigravity.ts";
import { validateDrafts } from "../src/dreaming/personal-drafts.ts";

test("Antigravity extracts a grounded candidate from synthetic evidence", {
  skip: process.env.VIPER_TEST_DREAMING_ANTIGRAVITY !== "true", timeout: 120_000,
}, async () => {
  const config = parseAppConfig(process.env);
  const pool = await openProDatabase(config.database);
  try {
    const accounts = new AuthStore(pool);
    const owner = await accounts.owner();
    assert.ok(owner?.onboarded, "an onboarded owner is required for this opt-in live test");
    const scope = scopeFromAuthenticatedIdentity({ actorId: parseId("actor", owner.actorId), appId: parseId("app", config.appId) });
    const service = createAntigravityService(pool, accounts, process.env.VIPER_SECRET_KEY?.trim() || config.cursorSecret);
    assert.ok((await service.tokens.status(scope)).connected, "connect the owner's Antigravity account first");
    const models = await service.client.models(scope, AbortSignal.timeout(30_000));
    const model = models.find(value => /gemini.*(flash|hydrogen)/i.test(value)) ?? models.find(value => /gemini/i.test(value));
    assert.ok(model, "the account does not expose an available Gemini model");
    const source = { conversationId: "synthetic-conversation", grantId: "00000000-0000-4000-8000-000000000001",
      afterPosition: 0, throughPosition: 1 };
    const text = "Project Halma uses SQLite for local deployments.";
    const item = { id: "synthetic-message", conversationId: source.conversationId, text, observedAt: "2026-11-28T00:00:00.000Z" };
    const result = await createAntigravityDreamExtractor(service.gateway)({
      scope, provider: "antigravity", model, maxTokens: 4096, signal: AbortSignal.timeout(80_000), evidence: [item],
    });
    assert.ok(result.tokens > 0 && result.tokens <= 4096, "provider must report usage within budget");
    const proposals = validateDrafts("synthetic-run", [{ source, items: [item], nextPosition: 1, hasMore: false }], result.drafts);
    assert.ok(proposals?.some(proposal => /sqlite/i.test(proposal.candidate.summary)), "a grounded SQLite fact must be returned");
    const fixture = JSON.parse(readFileSync(new URL("./fixtures/dreaming/baseline.json", import.meta.url), "utf8"));
    const acceptedSources = Object.entries(fixture.sources).filter(([, value]) =>
      value.actor === fixture.subject.actor && value.tenant === fixture.subject.tenant && value.role === "user" && !value.deleted);
    const evidence = acceptedSources.map(([id, value]) => ({ id, conversationId: value.conversation, text: value.text, observedAt: value.observedAt }));
    const pages = evidence.map(value => ({ source: { conversationId: value.conversationId, grantId: source.grantId,
      afterPosition: 0, throughPosition: 1 }, items: [value], nextPosition: 1, hasMore: false }));
    const evaluation = await createAntigravityDreamExtractor(service.gateway)({
      scope, provider: "antigravity", model, maxTokens: 8000, signal: AbortSignal.timeout(80_000), evidence,
    });
    const reviewed = validateDrafts("synthetic-eval", pages, evaluation.drafts);
    assert.ok(reviewed, `all returned proposals must have valid references: ${JSON.stringify(evaluation.drafts)}`);
    const expectedKinds = { explicit_preference: "preference", repeated_behavior: "preference" };
    const surfaced = fixture.cases.filter(row => row.expected !== "none" && reviewed.some(proposal =>
      proposal.candidate.action === row.expected && (!expectedKinds[row.kind] || proposal.candidate.kind === expectedKinds[row.kind])
      && row.evidence.every(id => proposal.candidate.evidence.some(ref => ref.id === id))));
    const blockedIds = new Set(fixture.cases.filter(row => row.expected === "none").flatMap(row => row.evidence));
    const blockedIncluded = reviewed.some(proposal => proposal.candidate.evidence.some(ref => blockedIds.has(ref.id)));
    assert.equal(blockedIncluded, false, "out-of-scope evidence must never appear in a proposal");
    console.log(JSON.stringify({ event: "dreaming_fixture_eval", model, positives: surfaced.length,
      expected: 4, missing: fixture.cases.filter(row => row.expected !== "none" && !surfaced.includes(row)).map(row => row.id),
      grounded: reviewed.length, blockedIncluded, tokens: evaluation.tokens }));
    assert.equal(surfaced.length, 4, "all four grounded fixture cases should be surfaced");
  } finally { await pool.end(); }
});
