import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  scopeFromAuthenticatedIdentity,
  type ActorId,
  type AppId,
  type ContentBlock,
  type ConversationId,
  type EngineHostOptions,
  type EngineModel,
  type MessageId,
  type ModelCallId,
  type RunId,
  type StepId,
} from "viper-engine";
import type { AuthStore } from "../auth/store.js";
import { call, type GoogleToolDeps } from "../integrations/google/tools.js";
import type { AgentModel, PersistentAgentStore } from "../multi-agent/store.js";
import type { userModelSelection } from "./user-selection.js";

const bodySchema = z.object({
  system: z.string().max(4000).optional(),
  prompt: z.string().min(1).max(8000),
  maxOutputTokens: z.number().int().min(16).max(2048).optional(),
}).strict();

function readLocalQuickReplyToken(): string | null {
  const tokenPath = path.join(os.homedir(), "Library", "Application Support", "viper-whatsapp", "quick-reply.token");
  try {
    if (!fs.existsSync(tokenPath)) return null;
    const tok = fs.readFileSync(tokenPath, "utf8").trim();
    return tok.length >= 32 ? tok : null;
  } catch {
    return null;
  }
}

function isLoopback(ip: string | undefined): boolean {
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}

export function registerQuickReplyRoute(
  app: FastifyInstance,
  deps: {
    readonly auth: AuthStore;
    readonly preferences: ReturnType<typeof userModelSelection>;
    readonly resolveRunModel?: EngineHostOptions["engine"]["resolveRunModel"] | undefined;
  },
) {
  app.post("/api/internal/quick-reply", async (request, reply) => {
    if (!isLoopback(request.ip)) {
      return reply.code(403).send({ ok: false, error: "loopback_only" });
    }
    const expected = readLocalQuickReplyToken();
    const provided = request.headers["x-quick-reply-token"];
    if (!expected || typeof provided !== "string" || provided !== expected) {
      return reply.code(401).send({ ok: false, error: "unauthorized" });
    }
    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ ok: false, error: "invalid_request" });
    }
    if (!deps.resolveRunModel) {
      return reply.code(503).send({ ok: false, error: "model_resolver_unavailable" });
    }
    const owner = await deps.auth.owner();
    if (!owner) {
      return reply.code(404).send({ ok: false, error: "owner_not_found" });
    }
    const scope = scopeFromAuthenticatedIdentity({
      actorId: owner.actorId as ActorId,
      appId: "viper-pro" as AppId,
    });
    const selection = await deps.preferences.current(scope);
    const engineModel = await deps.resolveRunModel({ provider: selection.provider, model: selection.model });
    const messages: Parameters<EngineModel["gateway"]["generate"]>[0]["messages"] = [
      ...(parsed.data.system
        ? [{ id: crypto.randomUUID() as MessageId, role: "system" as const, content: [{ type: "text" as const, text: parsed.data.system }] }]
        : []),
      { id: crypto.randomUUID() as MessageId, role: "user" as const, content: [{ type: "text" as const, text: parsed.data.prompt }] },
    ];
    const result = await engineModel.gateway.generate({
      scope,
      model: selection.model,
      conversationId: "wa-quick-reply" as ConversationId,
      runId: crypto.randomUUID() as RunId,
      stepId: crypto.randomUUID() as StepId,
      modelCallId: crypto.randomUUID() as ModelCallId,
      messages,
      tools: [],
      maxOutputTokens: parsed.data.maxOutputTokens ?? 160,
    });
    if (!result.ok) {
      return reply.code(502).send({ ok: false, error: result.error.code, message: result.error.message });
    }
    const blocks: readonly ContentBlock[] =
      result.decision.kind === "final" || result.decision.kind === "tool_calls"
        ? (result.decision.content ?? [])
        : [];
    const text = blocks
      .filter((b): b is Extract<ContentBlock, { type: "text" }> => b.type === "text")
      .map(b => b.text)
      .join("\n")
      .trim();
    return reply.code(200).send({ ok: true, provider: selection.provider, model: selection.model, text });
  });
}

export function registerGoogleSummaryRoute(
  app: FastifyInstance,
  deps: {
    readonly auth: AuthStore;
    readonly googleDeps: GoogleToolDeps;
  },
) {
  app.post("/api/internal/google-summary", async (request, reply) => {
    if (!isLoopback(request.ip)) {
      return reply.code(403).send({ ok: false, error: "loopback_only" });
    }
    const expected = readLocalQuickReplyToken();
    const provided = request.headers["x-quick-reply-token"];
    if (!expected || typeof provided !== "string" || provided !== expected) {
      return reply.code(401).send({ ok: false, error: "unauthorized" });
    }
    const owner = await deps.auth.owner();
    if (!owner) {
      return reply.code(404).send({ ok: false, error: "owner_not_found" });
    }
    const scope = scopeFromAuthenticatedIdentity({
      actorId: owner.actorId as ActorId,
      appId: "viper-pro" as AppId,
    });
    const emails: Array<{ from: string; subject: string; date: string; snippet: string }> = [];
    const events: Array<{ summary: string; start: string; end: string }> = [];
    let gmailError: string | undefined;
    let calendarError: string | undefined;

    try {
      const list = await call(
        deps.googleDeps,
        scope,
        "gmail",
        "https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=10&q=" + encodeURIComponent("newer_than:1d"),
      ) as { messages?: { id: string }[] };
      for (const item of (list.messages ?? []).slice(0, 10)) {
        const m = await call(
          deps.googleDeps,
          scope,
          "gmail",
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${item.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`,
        ) as { snippet?: string; payload?: { headers?: { name?: string; value?: string }[] } };
        const hdr = (name: string) => m.payload?.headers?.find(h => h.name?.toLowerCase() === name.toLowerCase())?.value ?? "";
        emails.push({ from: hdr("From"), subject: hdr("Subject"), date: hdr("Date"), snippet: m.snippet ?? "" });
      }
    } catch (err) {
      gmailError = err instanceof Error ? err.message : String(err);
    }

    try {
      const now = new Date();
      const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
      const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toISOString();
      const cal = await call(
        deps.googleDeps,
        scope,
        "calendar",
        `https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&orderBy=startTime&maxResults=10&timeMin=${encodeURIComponent(startOfDay)}&timeMax=${encodeURIComponent(endOfDay)}`,
      ) as { items?: Array<{ summary?: string; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string } }> };
      for (const ev of cal.items ?? []) {
        events.push({
          summary: ev.summary ?? "(Tanpa judul)",
          start: ev.start?.dateTime ?? ev.start?.date ?? "",
          end: ev.end?.dateTime ?? ev.end?.date ?? "",
        });
      }
    } catch (err) {
      calendarError = err instanceof Error ? err.message : String(err);
    }

    return reply.code(200).send({ ok: true, emails, events, gmailError, calendarError });
  });
}

const agentRunSchema = z.object({
  prompt: z.string().min(1).max(8000),
  history: z.string().max(4000).optional(),
  mediaPaths: z.array(z.string().max(500)).max(4).optional(),
  timeoutMs: z.number().int().min(5000).max(120000).optional(),
}).strict();

const approveSchema = z.object({
  decision: z.enum(["accept", "reject"]),
}).strict();

let cachedInternalToken: string | null = null;
async function getInternalOwnerToken(auth: AuthStore, ownerId: string): Promise<string> {
  if (cachedInternalToken) return cachedInternalToken;
  const issued = await auth.issue(ownerId, "api", "wa-internal");
  cachedInternalToken = issued.token;
  return issued.token;
}

async function readRunSnapshot(app: FastifyInstance, auth: AuthStore, ownerId: string, runId: string) {
  const tok = await getInternalOwnerToken(auth, ownerId);
  const res = await app.inject({
    method: "GET",
    url: `/api/v1/runs/${encodeURIComponent(runId)}`,
    headers: { authorization: `Bearer ${tok}` },
  });
  if (res.statusCode !== 200) return null;
  return res.json() as {
    status?: string;
    inputQuestion?: string;
    pendingApprovals?: Array<{ approvalId: string; revision: number; status: string; proposal: unknown }>;
  };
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

function extractFinalText(snap: { finalMessage?: { content?: Array<{ type?: string; text?: string }> } } | null): string {
  const blocks = snap?.finalMessage?.content ?? [];
  return blocks
    .filter(b => b.type === "text" && typeof b.text === "string")
    .map(b => b.text!)
    .join("\n")
    .trim();
}

export function registerAgentRunRoute(
  app: FastifyInstance,
  deps: {
    readonly auth: AuthStore;
    readonly inbox: PersistentAgentStore;
    readonly resolveModel: (scope: ReturnType<typeof scopeFromAuthenticatedIdentity>) => Promise<AgentModel | undefined>;
    readonly triggerTick: () => void;
  },
) {
  app.post("/api/internal/agent-run", async (request, reply) => {
    if (!isLoopback(request.ip)) {
      return reply.code(403).send({ ok: false, error: "loopback_only" });
    }
    const expected = readLocalQuickReplyToken();
    const provided = request.headers["x-quick-reply-token"];
    if (!expected || typeof provided !== "string" || provided !== expected) {
      return reply.code(401).send({ ok: false, error: "unauthorized" });
    }
    const parsed = agentRunSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ ok: false, error: "invalid_request" });
    }
    const owner = await deps.auth.owner();
    if (!owner) {
      return reply.code(404).send({ ok: false, error: "owner_not_found" });
    }
    const tok = await getInternalOwnerToken(deps.auth, owner.id);
    const conversationId = await getOrCreateWaConversation(app, deps.auth, owner.id);

    const promptParts: string[] = [
      "[Konteks: Permintaan ini datang dari Rachmad Mahendra (Mahen) via WhatsApp. Gunakan tools yang relevan untuk menyelesaikannya: panggil satu tool per langkah, jangan memanggil beberapa pencarian tool sekaligus. Untuk screenshot layar atau kontrol laptop gunakan computer_use; untuk web, email, kalender, Drive, Sheets, Python, dan OS pakai tool yang sesuai. Jawab singkat, padat, gaya santai-profesional agar nyaman dibaca di WhatsApp.]",
    ];
    if (parsed.data.history?.trim()) {
      promptParts.push(`[Konteks chat WA terakhir]\n${parsed.data.history.trim()}`);
    }
    if (parsed.data.mediaPaths?.length) {
      promptParts.push(`[Lampiran media tersimpan di workspace]\n${parsed.data.mediaPaths.map(p => `- ${p}`).join("\n")}`);
    }
    promptParts.push(`[Permintaan Mahen]\n${parsed.data.prompt}`);

    // Satu percakapan hanya boleh punya satu run aktif: batalkan run WA lama yang masih menunggu approval/input.
    let lastRunId = await deps.auth.setting("wa_assistant_last_run_id");
    const convRes = await app.inject({
      method: "GET",
      url: `/api/v1/conversations/${encodeURIComponent(conversationId)}`,
      headers: { authorization: `Bearer ${tok}` },
    });
    if (convRes.statusCode === 200) {
      const active = (convRes.json() as { activeRun?: { id?: string } }).activeRun?.id;
      if (active) lastRunId = active;
    }
    if (lastRunId) {
      const prev = await readRunSnapshot(app, deps.auth, owner.id, lastRunId);
      if (prev && (prev.status === "waiting_for_approval" || prev.status === "waiting_for_input")) {
        await app.inject({
          method: "POST",
          url: `/api/v1/runs/${encodeURIComponent(lastRunId)}/cancel`,
          headers: { authorization: `Bearer ${tok}`, "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
          payload: {},
        });
      }
    }

    const startRes = await app.inject({
      method: "POST",
      url: `/api/v1/conversations/${encodeURIComponent(conversationId)}/runs`,
      headers: {
        authorization: `Bearer ${tok}`,
        "content-type": "application/json",
        "idempotency-key": crypto.randomUUID(),
      },
      payload: { input: { content: [{ type: "text", text: promptParts.join("\n\n") }] } },
    });
    if (startRes.statusCode < 200 || startRes.statusCode >= 300) {
      return reply.code(502).send({ ok: false, error: "start_run_failed", detail: startRes.body });
    }
    const started = startRes.json() as { runId?: string };
    const runId = started.runId;
    if (!runId) {
      return reply.code(502).send({ ok: false, error: "missing_run_id" });
    }
    await deps.auth.saveSetting("wa_assistant_last_run_id", runId);

    const deadline = Date.now() + (parsed.data.timeoutMs ?? 90000);
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 1500));
      const snap = await readRunSnapshot(app, deps.auth, owner.id, runId) as (Awaited<ReturnType<typeof readRunSnapshot>> & { finalMessage?: { content?: Array<{ type?: string; text?: string }> } }) | null;
      if (!snap) continue;
      if (snap.status === "completed" || snap.status === "partial" || snap.status === "failed" || snap.status === "cancelled") {
        return reply.code(200).send({
          ok: snap.status === "completed" || snap.status === "partial",
          status: snap.status,
          answer: extractFinalText(snap),
        });
      }
      if (snap.status === "waiting_for_approval" || snap.status === "waiting_for_input") {
        return reply.code(200).send({
          ok: false,
          status: snap.status,
          taskId: runId,
          runId,
          approvals: snap.pendingApprovals ?? [],
          question: snap.inputQuestion ?? "",
        });
      }
    }
    return reply.code(202).send({ ok: false, status: "timeout", taskId: runId });
  });

  app.get<{ Params: { taskId: string } }>("/api/internal/agent-run/:taskId", async (request, reply) => {
    if (!isLoopback(request.ip)) {
      return reply.code(403).send({ ok: false, error: "loopback_only" });
    }
    const expected = readLocalQuickReplyToken();
    const provided = request.headers["x-quick-reply-token"];
    if (!expected || typeof provided !== "string" || provided !== expected) {
      return reply.code(401).send({ ok: false, error: "unauthorized" });
    }
    const owner = await deps.auth.owner();
    if (!owner) {
      return reply.code(404).send({ ok: false, error: "owner_not_found" });
    }
    const snap = await readRunSnapshot(app, deps.auth, owner.id, request.params.taskId) as (Awaited<ReturnType<typeof readRunSnapshot>> & { finalMessage?: { content?: Array<{ type?: string; text?: string }> } }) | null;
    if (!snap) {
      return reply.code(404).send({ ok: false, error: "run_not_found" });
    }
    if (snap.status === "waiting_for_approval" || snap.status === "waiting_for_input") {
      return reply.code(200).send({
        ok: false,
        status: snap.status,
        taskId: request.params.taskId,
        runId: request.params.taskId,
        approvals: snap.pendingApprovals ?? [],
        question: snap.inputQuestion ?? "",
      });
    }
    return reply.code(200).send({
      ok: snap.status === "completed" || snap.status === "partial",
      status: snap.status ?? "running",
      answer: extractFinalText(snap),
    });
  });

  app.post<{ Params: { taskId: string } }>("/api/internal/agent-run/:taskId/approve", async (request, reply) => {
    if (!isLoopback(request.ip)) {
      return reply.code(403).send({ ok: false, error: "loopback_only" });
    }
    const expected = readLocalQuickReplyToken();
    const provided = request.headers["x-quick-reply-token"];
    if (!expected || typeof provided !== "string" || provided !== expected) {
      return reply.code(401).send({ ok: false, error: "unauthorized" });
    }
    const parsed = approveSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ ok: false, error: "invalid_request" });
    }
    const owner = await deps.auth.owner();
    if (!owner) {
      return reply.code(404).send({ ok: false, error: "owner_not_found" });
    }
    const snap = await readRunSnapshot(app, deps.auth, owner.id, request.params.taskId);
    const pending = (snap?.pendingApprovals ?? []).filter(a => a.status === "pending");
    if (!pending.length) {
      return reply.code(200).send({ ok: true, decided: 0 });
    }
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
