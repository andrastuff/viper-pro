import type { TrustedScope } from "viper-engine";
import type { DreamingSettings } from "./contracts.js";
import { validateDrafts } from "./personal-drafts.js";
import type { DreamingExtractor } from "./personal-runner.js";

/** A bounded synthetic request verifies credentials, model and structured output without sending user history. */
export async function probeDreamModel(extract: DreamingExtractor, scope: TrustedScope, settings: DreamingSettings) {
  if (settings.mode !== "personal" || !settings.model) return false;
  const item = { id: "probe-message", conversationId: "probe-conversation", text: "Project Example uses SQLite for local storage.",
    observedAt: "2026-01-01T00:00:00.000Z" };
  const source = { conversationId: item.conversationId, grantId: "00000000-0000-4000-8000-000000000001", afterPosition: 0, throughPosition: 1 };
  try {
    const result = await extract({ scope, ...settings.model, maxTokens: settings.maxTokensPerRun,
      signal: AbortSignal.timeout(30_000), evidence: [item] });
    const drafts = validateDrafts("probe", [{ source, items: [item], nextPosition: 1, hasMore: false }], result.drafts);
    return drafts !== null && drafts.some(draft => /sqlite/i.test(draft.candidate.summary));
  } catch { return false; }
}
