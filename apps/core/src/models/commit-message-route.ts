import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  scopeFromAuthenticatedIdentity,
  type ContentBlock,
  type TrustedScope,
  type ConversationId,
  type EngineHostOptions,
  type EngineModel,
  type MessageId,
  type ModelCallId,
  type RunId,
  type StepId,
} from "viper-engine";
import type { userModelSelection } from "./user-selection.js";

type Identify = (request: FastifyRequest) => Promise<Parameters<typeof scopeFromAuthenticatedIdentity>[0] | undefined>;

const bodySchema = z.object({
  diff: z.string().min(1).max(60_000),
  files: z.array(z.string().max(300)).max(200).optional(),
  recent: z.array(z.string().max(200)).max(10).optional(),
}).strict();

const SYSTEM = [
  "You write git commit messages.",
  "Read the diff and describe WHAT changed and WHY in one Conventional Commits subject line (feat, fix, refactor, style, docs, test, chore), imperative mood, max 72 characters.",
  "If the change is large, add a blank line and up to 4 short bullet points ('- ...') for the main changes.",
  "Match the language and style of the recent commit subjects when they are provided.",
  "Never list file names as the message. Output only the commit message, no quotes and no code fences.",
].join(" ");

function cleanMessage(text: string): string {
  return text.replace(/^```[a-z]*\n?|\n?```$/g, "").replace(/^["'`]+|["'`]+$/g, "").trim();
}

type Generate = Parameters<EngineModel["gateway"]["generate"]>[0];

/** The model's input: recent subjects (to match their style), the changed files, then the diff. */
function commitPrompt({ diff, files, recent }: z.infer<typeof bodySchema>): string {
  return [
    recent?.length ? `Recent commit subjects:\n${recent.map(r => `- ${r}`).join("\n")}` : "",
    files?.length ? `Changed files:\n${files.join("\n")}` : "",
    `Diff:\n${diff}`,
  ].filter(Boolean).join("\n\n");
}

function generateRequest(scope: TrustedScope, model: string, prompt: string): Generate {
  return {
    scope,
    model,
    conversationId: "git-commit-message" as ConversationId,
    runId: crypto.randomUUID() as RunId,
    stepId: crypto.randomUUID() as StepId,
    modelCallId: crypto.randomUUID() as ModelCallId,
    messages: [
      { id: crypto.randomUUID() as MessageId, role: "system", content: [{ type: "text", text: SYSTEM }] },
      { id: crypto.randomUUID() as MessageId, role: "user", content: [{ type: "text", text: prompt }] },
    ],
    tools: [],
    maxOutputTokens: 300,
  };
}

/** Text blocks of a final (or tool-calling) answer, joined by newlines. */
function answerText(decision: { readonly kind: string; readonly content?: readonly ContentBlock[] | undefined }): string {
  const blocks: readonly ContentBlock[] = decision.kind === "final" || decision.kind === "tool_calls" ? (decision.content ?? []) : [];
  return blocks.filter((b): b is Extract<ContentBlock, { type: "text" }> => b.type === "text").map(b => b.text).join("\n");
}

/** POST /api/v1/git/commit-message: the signed-in user's selected model writes a commit message from a diff. */
export function registerCommitMessageRoute(
  app: FastifyInstance,
  deps: {
    readonly identify: Identify;
    readonly preferences: ReturnType<typeof userModelSelection>;
    readonly resolveRunModel?: EngineHostOptions["engine"]["resolveRunModel"] | undefined;
  },
) {
  app.post("/api/v1/git/commit-message", async (request, reply) => {
    const identity = await deps.identify(request);
    if (!identity) return reply.code(401).send({ ok: false, error: "unauthorized" });
    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ ok: false, error: "invalid_request" });
    if (!deps.resolveRunModel) return reply.code(503).send({ ok: false, error: "model_resolver_unavailable" });

    const scope = scopeFromAuthenticatedIdentity(identity);
    const selection = await deps.preferences.current(scope);
    const engineModel = await deps.resolveRunModel({ provider: selection.provider, model: selection.model });
    const result = await engineModel.gateway.generate(generateRequest(scope, selection.model, commitPrompt(parsed.data)));
    if (!result.ok) return reply.code(502).send({ ok: false, error: result.error.code, message: result.error.message });
    const text = cleanMessage(answerText(result.decision));
    if (!text) return reply.code(502).send({ ok: false, error: "empty_message" });
    return reply.code(200).send({ ok: true, message: text });
  });
}
