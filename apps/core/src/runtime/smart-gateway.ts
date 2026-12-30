import type { EngineModel, Message, TrustedScope } from "viper-engine";
import { applySmartContext, type ContextAnalysis, type RecoveredPitfall } from "./smart-context.js";
import { sharedPrefixProbe } from "./prefix-probe.js";
import { placeRunContextAtRunStart, runContextPlacementEnabled, RUN_CONTEXT_ID, sharedRunContextMemory } from "./run-context-placement.js";
import { compactionStabilizerEnabled, sharedCompactionStabilizer } from "./compaction-stabilizer.js";
import { sharedSelfCheck } from "./self-check/gate.js";
import { addDynamicToolGuidance } from "./dynamic-guidance.js";
import { defuseToolOutput } from "./trusted-markers.js";
import { contextCalibration } from "../models/context-calibration.js";
import { isCompactedToolText } from "./observation-dedupe.js";
import { canonicalMessages } from "./canonical-messages.js";
import { calculationContext } from "./calculation-context.js";
import { sharedCompositionTracker } from "./context-composition.js";
import { estimateRatio, sharedEventLoopMeter, sharedProjectionTimer, sharedSyncSections } from "./context-telemetry.js";
import { projectTelegramOrigin } from "../channels/telegram/origin.js";
import { slimAnthropicMcpTools } from "./anthropic-tool-schema.js";
import { historySummaryProjectionEnabled, projectHistorySummary } from "./history-summary.js";
import type { ContextNotes } from "./context-notes.js";
import type { AgentLookup } from "../custom-agents/definition.js";
import { narrowEngineTools } from "../custom-agents/prompt.js";
import { compactedFactsEnabled, rememberToolFacts, withCompactedFacts } from "./compacted-facts.js";

type Gateway = EngineModel["gateway"];
type ModelRequest = Parameters<Gateway["generate"]>[0];
type ModelCallOptions = Parameters<Gateway["generate"]>[1];

function placeContext(messages: ModelRequest["messages"]) {
  const enabled = runContextPlacementEnabled() && messages.some(message => message.role === "system" && message.id === RUN_CONTEXT_ID);
  return { messages: enabled ? placeRunContextAtRunStart(messages) : messages, memory: enabled ? sharedRunContextMemory : undefined };
}

function compactedOutput(message: ModelRequest["messages"][number]): boolean {
  const block = message.content[0];
  const text = block?.type === "text" ? block.text : "";
  if (message.role === "assistant") {
    return text === "[Assistant text compacted]" || (message.toolCalls?.some(call => call.arguments._compacted === true) ?? false);
  }
  return message.role === "tool" && isCompactedToolText(text);
}

function hasEmbeddedMessageId(message: ModelRequest["messages"][number]): boolean {
  const marker = `Source messageId: ${message.id}`;
  return message.content.some(block => block.type === "text" && block.text.includes(marker));
}

function buildRecallGuidance(request: ModelRequest, readerName: string): string {
  const conversation = JSON.stringify(request.conversationId);
  const searcher = request.tools.find(tool => tool.name === "os__conversation_search" || tool.name === "conversation_search");
  if (!searcher) {
    return `Fetch old evidence with ${readerName} using conversationId=${conversation} and messageId. To find an ID, use includeToolIndex, then page with nextPosition or offset.`;
  }
  return `Fetch old evidence with ${readerName} using conversationId=${conversation} and messageId (or includeToolIndex for argument locators). If an ID is no longer in context, find it with ${searcher.name} on conversationId=${conversation} (add includeTools: true for compacted tool results).`;
}

/**
 * Shown next to a history summary, to DeepSeek only: it carried out requests that an earlier decision in the summarized part
 * had ruled out. 80 unseen questions from 8 chats (2026-12-29): violations 25.8% -> 15.8%; requests that should simply be done
 * stayed at 185 -> 184 of 200. The same text in the static core prompt did not help, and other models were not measured.
 */
export const EARLIER_DECISIONS_RULE = "Before changing something, check whether this conversation already decided, rejected, measured or blocked it; when older messages are summarized, search the archive for the topic first. If the request conflicts with that, do not start: say in the first sentence what was decided and why, then give the option you recommend and ask. If the user already knows it and still wants it, do it.";

function withRecallHint(request: ModelRequest, messages: ModelRequest["messages"]): ModelRequest["messages"] {
  const reader = request.tools.find(tool => tool.name === "os__conversation_read" || tool.name === "conversation_read");
  if (!reader) return messages;
  const summary = messages.findIndex(message => message.role === "user" && String(message.id).startsWith("context-"));
  const firstCompacted = messages.findIndex(compactedOutput);
  const index = summary >= 0 ? summary : firstCompacted;
  if (index < 0) return messages;
  const recall = buildRecallGuidance(request, reader.name);
  const general = summary >= 0 && /^deepseek-/i.test(request.model) ? `${recall} ${EARLIER_DECISIONS_RULE}` : recall;
  return messages.map((message, i) => {
    const reference = compactedOutput(message) && !hasEmbeddedMessageId(message) ? `Archive messageId=${message.id}.` : "";
    const text = i === index ? [reference, general].filter(Boolean).join(" ") : reference;
    return text ? { ...message, content: [...message.content, { type: "text", text }] } : message;
  });
}

export interface SmartGatewayHooks {
  /** No longer injected into the prompt: a list that changes between steps breaks prompt caching (file tools report dirtyFilesRemaining themselves). */
  readonly listDirtyFiles?: () => readonly string[];
  readonly onPitfallRecovered?: (scope: TrustedScope, pitfall: RecoveredPitfall) => Promise<void> | void;
  /** Model-written notes next to the engine's history summary; absent = code-only summary. */
  readonly notes?: ContextNotes;
  /** Agents built in Settings see only the sub-agents chosen for them. */
  readonly agents?: AgentLookup;
}

/**
 * projection: how often/long the smart pipeline ran for this call. syncMs: hand-measured synchronous sections since the previous call
 * (prefixProbe, composition, selfCheck, estimate). eventLoop: lag since the previous call; what syncMs does not explain comes from elsewhere.
 */
function timingFields(request: ModelRequest) {
  return { projection: sharedProjectionTimer.take(String(request.modelCallId)) ?? null,
    syncMs: sharedSyncSections.drain() ?? null, eventLoop: sharedEventLoopMeter.snapshot() ?? null };
}

function logComposition(request: ModelRequest, provider: string | undefined, lengths?: ReadonlyMap<object, number>) {
  try {
    const prefix = sharedPrefixProbe.forRun(String(request.runId)).at(-1);
    const current = prefix?.modelCallId === String(request.modelCallId) ? prefix : undefined;
    const record = sharedSyncSections.measure("composition", () => sharedCompositionTracker.record(request, provider, Date.now(), lengths));
    const prefixChange = current?.change ?? null;
    console.log(JSON.stringify({ ...record, prefixChange, toolsChanged: current?.toolsChanged ?? null, ...timingFields(request) }));
    return { gapExceedsTtl: record.gapExceedsTtl, prefixChange };
  } catch { return undefined; /* measurement is optional */ }
}

/**
 * The whole smart pipeline runs in the engine's projectObservations hook, i.e. BEFORE prepareContext estimates the
 * tokens and TokenBudget.reserve reserves them, so run-context placement, steering notes, dynamic guidance and recall
 * hints are budgeted instead of being added after the reservation (P1-E2). The pre-injection analysis is stashed per
 * model call so generate can feed self-check/pitfall detection the same history it saw before injection.
 */
interface SmartState { readonly stable: readonly Message[]; readonly analysis: ContextAnalysis; }
const pendingAnalysis = new Map<string, SmartState>();
const MAX_PENDING = 256;

function smartPipeline(request: ModelRequest, input: readonly Message[], notes?: ContextNotes) {
  // The engine compacts before this hook: remember facts of whole tool outputs, re-attach them to compacted ones.
  const facts = compactedFactsEnabled();
  if (facts) rememberToolFacts(input);
  const messages = facts ? withCompactedFacts(input) : input;
  if (messages !== input) {
    const kept = messages.filter((message, i) => message !== input[i]).length;
    console.log(JSON.stringify({ event: "viper_compacted_facts", runId: request.runId, modelCallId: request.modelCallId, kept }));
  }
  const stable = compactionStabilizerEnabled() ? sharedCompactionStabilizer.apply(String(request.conversationId), messages) : messages;
  const summarized = historySummaryProjectionEnabled() ? projectHistorySummary(stable) : stable;
  const smart = applySmartContext(notes ? notes.apply(request, summarized) : summarized);
  const placed = placeContext(calculationContext(request.model, defuseToolOutput(smart.messages)));
  const projected = canonicalMessages(withRecallHint(request, addDynamicToolGuidance(projectTelegramOrigin(placed.messages), placed.memory)));
  return { projected, stable, analysis: smart.analysis };
}

function projectObservations(messages: readonly Message[], request: ModelRequest, notes?: ContextNotes): readonly Message[] {
  const key = String(request.modelCallId);
  const { projected, stable, analysis } = sharedProjectionTimer.time(key, () => smartPipeline(request, messages, notes));
  pendingAnalysis.delete(key);
  pendingAnalysis.set(key, { stable, analysis });
  while (pendingAnalysis.size > MAX_PENDING) pendingAnalysis.delete(pendingAnalysis.keys().next().value as string);
  return projected;
}

function observePrefix(request: ModelRequest, messages: readonly Message[]) {
  try { return sharedSyncSections.measure("prefixProbe", () => sharedPrefixProbe.observe(String(request.runId), String(request.modelCallId), messages, request.tools, request.stableToolCount)); } catch { return undefined; }
}

function notifyRecoveries(hooks: SmartGatewayHooks, request: ModelRequest, recovered: readonly RecoveredPitfall[], seen: Set<string>): void {
  if (!hooks.onPitfallRecovered || recovered.length === 0) return;
  for (const item of recovered) {
    const dedupeKey = `${request.runId}:${item.tool}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    if (seen.size > 200) seen.clear();
    void Promise.resolve(hooks.onPitfallRecovered(request.scope, item)).catch(() => undefined);
  }
}

/**
 * Wraps any EngineModel gateway so outbound requests deduplicate exact observations, attach thrashing/verification
 * notes to the tool result that caused them, and report pitfall recoveries. Cache-safe: the system messages and all
 * but the newest batch stay identical between steps. Message transformation happens in projectObservations (budgeted);
 * generate only runs side effects and forwards the already-projected request.
 */
export function wrapSmartModel<B extends EngineModel & { readonly provider?: string; readonly model?: string }>(
  binding: B,
  hooks: SmartGatewayHooks = {},
): B {
  const seenRecoveries = new Set<string>();
  const inner = binding.gateway;

  const gateway: Gateway = {
    get capabilities() { return inner.capabilities; },
    projectObservations: (messages, request) => projectObservations(messages, request, hooks.notes),
    generate: (request: ModelRequest, options?: ModelCallOptions) => {
      const key = String(request.modelCallId);
      const stashed = pendingAnalysis.get(key);
      pendingAnalysis.delete(key);
      // Engine paths arrive already projected (stash hit); a direct call without projection falls back to the pipeline.
      const fallback = stashed === undefined ? smartPipeline(request, request.messages, hooks.notes) : undefined;
      const projected = fallback === undefined ? request : { ...request, messages: fallback.projected };
      const stable = stashed?.stable ?? fallback!.stable;
      // Every provider gets the slim schemas: the draft-07 `$schema` URL and long descriptions are paid on each call.
      const outbound = { ...projected, tools: slimAnthropicMcpTools(narrowEngineTools(projected.tools, request.scope?.actorId, hooks.agents)) };
      const analysis = stashed?.analysis ?? fallback!.analysis;
      const selfCheck = sharedSelfCheck();
      sharedSyncSections.measure("selfCheckBefore", () => selfCheck.beforeCall(request, stable, analysis.steps));
      const lengths = observePrefix(outbound, outbound.messages);
      notifyRecoveries(hooks, request, analysis.recoveredPitfalls, seenRecoveries);
      const callContext = logComposition(outbound, binding.provider, lengths);
      return inner.generate(outbound, options).then(result => {
        if (binding.provider && result.usage.source === "provider") {
          const estimated = sharedSyncSections.measure("estimate", () => contextCalibration.observeRequest(binding.provider!, outbound, result.usage.inputTokens));
          const ratio = estimateRatio(estimated, result.usage.inputTokens);
          if (ratio !== null) {
            console.log(JSON.stringify({ event: "viper_context_estimate", runId: request.runId, modelCallId: request.modelCallId,
              provider: binding.provider, model: request.model, estimatedInputTokens: estimated, actualInputTokens: result.usage.inputTokens, ratio }));
          }
        }
        sharedSyncSections.measure("selfCheckAfter", () => selfCheck.afterCall(request, result, callContext));
        if (result.ok) void hooks.notes?.refresh(outbound, binding.provider, inner); // background: the run never waits for it
        return result;
      });
    },
  };

  return { ...binding, gateway };
}
