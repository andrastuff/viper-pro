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
import type { userModelSelection } from "./user-selection.js";

const bodySchema = z.object({
  system: z.string().max(2000).optional(),
  prompt: z.string().min(1).max(2000),
  maxOutputTokens: z.number().int().min(16).max(512).optional(),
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
