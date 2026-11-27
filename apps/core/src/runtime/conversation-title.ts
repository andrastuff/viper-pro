import { createModelTitler, type EngineHttpOptions, type EngineModel, type TrustedScope } from "viper-engine";

export interface ProTitlerDeps {
  readonly defaultModel: EngineModel;
  readonly resolveRunModel?: (pinned?: { readonly provider: string; readonly model: string }) => Promise<EngineModel> | EngineModel;
  readonly currentSelection?: (scope: TrustedScope) => Promise<{ readonly provider: string; readonly model: string }>;
}

const HANDOFF_BLOCK_RE = /^\[KONTEKS LANJUTAN\]\r?\n([\s\S]*?)\r?\n\[\/KONTEKS LANJUTAN\](?:\r?\n+([\s\S]*))?$/;

/** Strips the [KONTEKS LANJUTAN] wrapper so the titler focuses on the user's actual prompt and the assistant's answer. */
export function cleanQuestionForTitle(question: string): string {
  const trimmed = question.trim();
  const match = HANDOFF_BLOCK_RE.exec(trimmed);
  if (!match) return trimmed;
  const body = (match[2] ?? "").trim();
  if (body) return body;
  return (match[1] ?? "").trim() || trimmed;
}

/**
 * Builds `EngineHttpOptions.titleConversation` using the user's currently selected model
 * (falling back to the default engine model) via `viper-engine`'s `createModelTitler`.
 */
export function createProConversationTitler(deps: ProTitlerDeps): NonNullable<EngineHttpOptions["titleConversation"]> {
  return async (scope, exchange) => {
    let model = deps.defaultModel;
    if (deps.resolveRunModel) {
      const selection = deps.currentSelection ? await deps.currentSelection(scope).catch(() => undefined) : undefined;
      model = await Promise.resolve(deps.resolveRunModel(selection)).catch(() => deps.defaultModel);
    }
    const question = cleanQuestionForTitle(exchange.question);
    return createModelTitler(model)(scope, { question, answer: exchange.answer });
  };
}
