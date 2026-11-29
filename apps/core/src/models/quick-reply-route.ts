import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ContentBlock, ConversationId, EngineHostOptions, EngineModel, MessageId, ModelCallId, RunId, StepId, TrustedScope } from "viper-engine";
import type { AuthStore } from "../auth/store.js";
import { internalGuard, ownerScope } from "./internal-guard.js";
import type { userModelSelection } from "./user-selection.js";

const bodySchema = z.object({
  system: z.string().max(4000).optional(),
  prompt: z.string().min(1).max(8000),
  maxOutputTokens: z.number().int().min(16).max(2048).optional(),
}).strict();

type Generate = Parameters<EngineModel["gateway"]["generate"]>[0];
type Decision = { readonly kind: string; readonly content?: readonly ContentBlock[] | undefined };

function messagesFor(body: z.infer<typeof bodySchema>): Generate["messages"] {
  const text = (value: string) => [{ type: "text" as const, text: value }];
  return [
    ...(body.system ? [{ id: crypto.randomUUID() as MessageId, role: "system" as const, content: text(body.system) }] : []),
    { id: crypto.randomUUID() as MessageId, role: "user" as const, content: text(body.prompt) },
  ];
}

function generateRequest(scope: TrustedScope, model: string, body: z.infer<typeof bodySchema>): Generate {
  return {
    scope,
    model,
    conversationId: "wa-quick-reply" as ConversationId,
    runId: crypto.randomUUID() as RunId,
    stepId: crypto.randomUUID() as StepId,
    modelCallId: crypto.randomUUID() as ModelCallId,
    messages: messagesFor(body),
    tools: [],
    maxOutputTokens: body.maxOutputTokens ?? 160,
  };
}

/** Text blocks of a final (or tool-calling) answer, joined by newlines. */
function answerText(decision: Decision): string {
  const blocks: readonly ContentBlock[] = decision.kind === "final" || decision.kind === "tool_calls" ? (decision.content ?? []) : [];
  return blocks
    .filter((b): b is Extract<ContentBlock, { type: "text" }> => b.type === "text")
    .map(b => b.text)
    .join("\n")
    .trim();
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
    if (!internalGuard(request, reply)) return reply;
    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ ok: false, error: "invalid_request" });
    if (!deps.resolveRunModel) return reply.code(503).send({ ok: false, error: "model_resolver_unavailable" });
    const owner = await deps.auth.owner();
    if (!owner) return reply.code(404).send({ ok: false, error: "owner_not_found" });
    const scope = ownerScope(owner);
    const selection = await deps.preferences.current(scope);
    const engineModel = await deps.resolveRunModel({ provider: selection.provider, model: selection.model });
    const result = await engineModel.gateway.generate(generateRequest(scope, selection.model, parsed.data));
    if (!result.ok) return reply.code(502).send({ ok: false, error: result.error.code, message: result.error.message });
    return reply.code(200).send({ ok: true, provider: selection.provider, model: selection.model, text: answerText(result.decision) });
  });
}
