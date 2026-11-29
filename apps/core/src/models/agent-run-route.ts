import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { TrustedScope } from "viper-engine";
import type { AuthStore } from "../auth/store.js";
import type { AgentModel, PersistentAgentStore } from "../multi-agent/store.js";
import { internalGuard } from "./internal-guard.js";

const agentRunSchema = z.object({
  prompt: z.string().min(1).max(8000),
  history: z.string().max(4000).optional(),
  mediaPaths: z.array(z.string().max(500)).max(4).optional(),
  timeoutMs: z.number().int().min(5000).max(120000).optional(),
}).strict();

const approveSchema = z.object({
  decision: z.enum(["accept", "reject"]),
}).strict();

interface RunSnapshot {
  status?: string;
  inputQuestion?: string;
  pendingApprovals?: Array<{ approvalId: string; revision: number; status: string; proposal: unknown }>;
  finalMessage?: { content?: Array<{ type?: string; text?: string }> };
}

const WAITING = new Set(["waiting_for_approval", "waiting_for_input"]);
const FINISHED = new Set(["completed", "partial", "failed", "cancelled"]);
const succeeded = (status: string | undefined) => status === "completed" || status === "partial";

let cachedInternalToken: string | null = null;
async function getInternalOwnerToken(auth: AuthStore, ownerId: string): Promise<string> {
  if (cachedInternalToken) return cachedInternalToken;
  const issued = await auth.issue(ownerId, "api", "wa-internal");
  cachedInternalToken = issued.token;
  return issued.token;
}

async function readRunSnapshot(app: FastifyInstance, auth: AuthStore, ownerId: string, runId: string): Promise<RunSnapshot | null> {
  const tok = await getInternalOwnerToken(auth, ownerId);
  const res = await app.inject({
    method: "GET",
    url: `/api/v1/runs/${encodeURIComponent(runId)}`,
    headers: { authorization: `Bearer ${tok}` },
  });
  if (res.statusCode !== 200) return null;
  return res.json() as RunSnapshot;
}

async function getOrCreateWaConversation(app: FastifyInstance, auth: AuthStore, ownerId: string): Promise<string> {
  const saved = await auth.setting("wa_assistant_conversation_id");
  const tok = await getInternalOwnerToken(auth, ownerId);
  if (saved) {
    const chk = await app.inject({
      method: "GET",
      url: `/api/v1/conversations/${encodeURIComponent(saved)}`,
      headers: { authorization: `Bearer ${tok}` },
    });
    if (chk.statusCode === 200) return saved;
  }
  const created = await app.inject({
    method: "POST",
    url: "/api/v1/conversations",
    headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
    payload: { title: "WhatsApp Mahen Assistant" },
  });
  const body = created.json() as { conversationId?: string };
  if (!body.conversationId) throw new Error("failed_to_create_wa_conversation");
  await auth.saveSetting("wa_assistant_conversation_id", body.conversationId);
  return body.conversationId;
}

function extractFinalText(snap: RunSnapshot | null): string {
  const blocks = snap?.finalMessage?.content ?? [];
  return blocks
    .filter(b => b.type === "text" && typeof b.text === "string")
    .map(b => b.text!)
    .join("\n")
    .trim();
}

const PERSONA = "[Konteks: Permintaan ini datang dari Rachmad Mahendra (Mahen) via WhatsApp. Gunakan tools yang relevan untuk menyelesaikannya: panggil satu tool per langkah, jangan memanggil beberapa pencarian tool sekaligus. Untuk screenshot layar atau kontrol laptop gunakan computer_use; untuk web, email, kalender, Drive, Sheets, Python, dan OS pakai tool yang sesuai. Jawab singkat, padat, gaya santai-profesional agar nyaman dibaca di WhatsApp.]";

function buildPrompt(body: z.infer<typeof agentRunSchema>): string {
  const parts = [PERSONA];
  if (body.history?.trim()) parts.push(`[Konteks chat WA terakhir]\n${body.history.trim()}`);
  if (body.mediaPaths?.length) parts.push(`[Lampiran media tersimpan di workspace]\n${body.mediaPaths.map(p => `- ${p}`).join("\n")}`);
  parts.push(`[Permintaan Mahen]\n${body.prompt}`);
  return parts.join("\n\n");
}

/** One conversation may have only one active run: cancel an old WhatsApp run that is still waiting for approval or input. */
async function cancelStaleRun(app: FastifyInstance, auth: AuthStore, ownerId: string, tok: string, conversationId: string) {
  let lastRunId = await auth.setting("wa_assistant_last_run_id");
  const convRes = await app.inject({ method: "GET", url: `/api/v1/conversations/${encodeURIComponent(conversationId)}`, headers: { authorization: `Bearer ${tok}` } });
  if (convRes.statusCode === 200) {
    const active = (convRes.json() as { activeRun?: { id?: string } }).activeRun?.id;
    if (active) lastRunId = active;
  }
  if (!lastRunId) return;
  const prev = await readRunSnapshot(app, auth, ownerId, lastRunId);
  if (!prev?.status || !WAITING.has(prev.status)) return;
  await app.inject({
    method: "POST",
    url: `/api/v1/runs/${encodeURIComponent(lastRunId)}/cancel`,
    headers: { authorization: `Bearer ${tok}`, "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
    payload: {},
  });
}

type Reply = { readonly code: number; readonly body: Record<string, unknown> };

const waitingReply = (snap: RunSnapshot, runId: string): Reply => ({ code: 200, body: {
  ok: false, status: snap.status, taskId: runId, runId, approvals: snap.pendingApprovals ?? [], question: snap.inputQuestion ?? "" } });

/** Polls the run every 1.5 s until it finishes, needs the user, or the deadline passes (then 202 + taskId so the caller can poll later). */
async function awaitRun(app: FastifyInstance, auth: AuthStore, ownerId: string, runId: string, timeoutMs: number): Promise<Reply> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 1500));
    const snap = await readRunSnapshot(app, auth, ownerId, runId);
    if (!snap?.status) continue;
    if (FINISHED.has(snap.status)) return { code: 200, body: { ok: succeeded(snap.status), status: snap.status, answer: extractFinalText(snap) } };
    if (WAITING.has(snap.status)) return waitingReply(snap, runId);
  }
  return { code: 202, body: { ok: false, status: "timeout", taskId: runId } };
}

/** Starts the run in the WhatsApp conversation; the run id, or the error reply to send. */
async function startRun(app: FastifyInstance, tok: string, conversationId: string, prompt: string): Promise<{ runId: string } | Reply> {
  const startRes = await app.inject({
    method: "POST",
    url: `/api/v1/conversations/${encodeURIComponent(conversationId)}/runs`,
    headers: { authorization: `Bearer ${tok}`, "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
    payload: { input: { content: [{ type: "text", text: prompt }] } },
  });
  if (startRes.statusCode < 200 || startRes.statusCode >= 300) return { code: 502, body: { ok: false, error: "start_run_failed", detail: startRes.body } };
  const runId = (startRes.json() as { runId?: string }).runId;
  return runId ? { runId } : { code: 502, body: { ok: false, error: "missing_run_id" } };
}

type Deps = {
  readonly auth: AuthStore;
  readonly inbox: PersistentAgentStore;
  readonly resolveModel: (scope: TrustedScope) => Promise<AgentModel | undefined>;
  readonly triggerTick: () => void;
};

export function registerAgentRunRoute(app: FastifyInstance, deps: Deps) {
  app.post("/api/internal/agent-run", async (request, reply) => {
    if (!internalGuard(request, reply)) return reply;
    const parsed = agentRunSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ ok: false, error: "invalid_request" });
    const owner = await deps.auth.owner();
    if (!owner) return reply.code(404).send({ ok: false, error: "owner_not_found" });
    const tok = await getInternalOwnerToken(deps.auth, owner.id);
    const conversationId = await getOrCreateWaConversation(app, deps.auth, owner.id);
    await cancelStaleRun(app, deps.auth, owner.id, tok, conversationId);

    const started = await startRun(app, tok, conversationId, buildPrompt(parsed.data));
    if (!("runId" in started)) return reply.code(started.code).send(started.body);
    await deps.auth.saveSetting("wa_assistant_last_run_id", started.runId);
    const outcome = await awaitRun(app, deps.auth, owner.id, started.runId, parsed.data.timeoutMs ?? 90000);
    return reply.code(outcome.code).send(outcome.body);
  });

  app.get<{ Params: { taskId: string } }>("/api/internal/agent-run/:taskId", async (request, reply) => {
    if (!internalGuard(request, reply)) return reply;
    const owner = await deps.auth.owner();
    if (!owner) return reply.code(404).send({ ok: false, error: "owner_not_found" });
    const taskId = request.params.taskId;
    const snap = await readRunSnapshot(app, deps.auth, owner.id, taskId);
    if (!snap) return reply.code(404).send({ ok: false, error: "run_not_found" });
    if (snap.status && WAITING.has(snap.status)) return reply.code(200).send(waitingReply(snap, taskId).body);
    return reply.code(200).send({ ok: succeeded(snap.status), status: snap.status ?? "running", answer: extractFinalText(snap) });
  });

  app.post<{ Params: { taskId: string } }>("/api/internal/agent-run/:taskId/approve", async (request, reply) => {
    if (!internalGuard(request, reply)) return reply;
    const parsed = approveSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ ok: false, error: "invalid_request" });
    const owner = await deps.auth.owner();
    if (!owner) return reply.code(404).send({ ok: false, error: "owner_not_found" });
    const snap = await readRunSnapshot(app, deps.auth, owner.id, request.params.taskId);
    const pending = (snap?.pendingApprovals ?? []).filter(a => a.status === "pending");
    if (!pending.length) return reply.code(200).send({ ok: true, decided: 0 });
    const tok = await getInternalOwnerToken(deps.auth, owner.id);
    let decided = 0;
    for (const a of pending) {
      const dRes = await app.inject({
        method: "POST",
        url: `/api/v1/approvals/${encodeURIComponent(a.approvalId)}/decision`,
        headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
        payload: { expectedRevision: a.revision, proposal: a.proposal, decision: parsed.data.decision },
      });
      if (dRes.statusCode >= 200 && dRes.statusCode < 300) decided++;
    }
    return reply.code(200).send({ ok: true, decided });
  });
}
