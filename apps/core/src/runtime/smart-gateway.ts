import type { EngineModel, TrustedScope } from "viper-engine";
import { applySmartContext, projectRepeatedObservations, type RecoveredPitfall } from "./smart-context.js";
import { sharedPrefixProbe } from "./prefix-probe.js";
import { placeRunContextAtRunStart, runContextPlacementEnabled, RUN_CONTEXT_ID, sharedRunContextMemory } from "./run-context-placement.js";
import { compactionStabilizerEnabled, sharedCompactionStabilizer } from "./compaction-stabilizer.js";
import { sharedSelfCheck } from "./self-check/gate.js";
import { addDynamicToolGuidance } from "./dynamic-guidance.js";
import { defuseToolOutput } from "./trusted-markers.js";
import { contextCalibration } from "../models/context-calibration.js";
import { isCompactedToolText } from "./observation-dedupe.js";
import { canonicalMessages } from "./canonical-messages.js";
import { sharedCompositionTracker } from "./context-composition.js";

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
    return text === "[Assistant text compacted]" || (message.toolCalls?.some(call =>
      call.arguments._compacted === true && Object.keys(call.arguments).length === 1) ?? false);
  }
  return message.role === "tool" && isCompactedToolText(text);
}

function withRecallHint(request: ModelRequest, messages: ModelRequest["messages"]): ModelRequest["messages"] {
  const reader = request.tools.find(tool => tool.name === "os__conversation_read" || tool.name === "conversation_read");
  if (!reader) return messages;
  const summary = messages.findIndex(message => message.role === "user" && String(message.id).startsWith("context-"));
  const firstCompacted = messages.findIndex(compactedOutput);
  const index = summary >= 0 ? summary : firstCompacted;
  if (index < 0) return messages;
  const conversation = JSON.stringify(request.conversationId);
  const general = `Ambil bukti lama lewat ${reader.name} dengan conversationId=${conversation} dan messageId. Untuk mencari ID, gunakan includeToolIndex, lalu nextPosition atau offset bila perlu.`;
  return messages.map((message, i) => {
    const reference = compactedOutput(message) ? `Arsip messageId=${message.id}.` : "";
    const text = i === index ? [reference, general].filter(Boolean).join(" ") : reference;
    return text ? { ...message, content: [...message.content, { type: "text", text }] } : message;
  });
}

export interface SmartGatewayHooks {
  /** No longer injected into the prompt: a list that changes between steps breaks prompt caching (file tools report dirtyFilesRemaining themselves). */
  readonly listDirtyFiles?: () => readonly string[];
  readonly onPitfallRecovered?: (scope: TrustedScope, pitfall: RecoveredPitfall) => Promise<void> | void;
}

function logComposition(request: ModelRequest, provider: string | undefined) {
  try {
    const prefix = sharedPrefixProbe.forRun(String(request.runId)).at(-1);
    const current = prefix?.modelCallId === String(request.modelCallId) ? prefix : undefined;
    console.log(JSON.stringify({ ...sharedCompositionTracker.record(request, provider),
      prefixChange: current?.change ?? null, toolsChanged: current?.toolsChanged ?? null }));
  } catch { /* measurement is optional */ }
}

/**
 * Wraps any EngineModel gateway so outbound requests deduplicate exact observations,
 * thrashing/verification notes attached to the tool result that caused them, and pitfall recovery notifications.
 * Cache-safe: the system messages and all but the newest batch of messages stay identical between steps.
 */
export function wrapSmartModel<B extends EngineModel & { readonly provider?: string; readonly model?: string }>(
  binding: B,
  hooks: SmartGatewayHooks = {},
): B {
  const seenRecoveries = new Set<string>();
  const inner = binding.gateway;

  const gateway: Gateway = {
    get capabilities() { return inner.capabilities; },
    projectObservations: projectRepeatedObservations,
    generate: (request: ModelRequest, options?: ModelCallOptions) => {
      // Reuse unchanged summaries without extending the engine's cut.
      const stable = compactionStabilizerEnabled() ? sharedCompactionStabilizer.apply(String(request.conversationId), request.messages) : request.messages;
      const smart = applySmartContext(stable);
      const analysis = smart.analysis;
      // Tool output is untrusted: defuse Viper's own markers in it before the real run-context and advice notes are added.
      const placed = placeContext(defuseToolOutput(smart.messages));
      const selfCheck = sharedSelfCheck();
      selfCheck.beforeCall(request, stable, analysis.steps);
      const messages = canonicalMessages(withRecallHint(request, addDynamicToolGuidance(placed.messages, placed.memory)));
      try { sharedPrefixProbe.observe(String(request.runId), String(request.modelCallId), messages, request.tools); } catch { /* diagnostics must never break a model call */ }
      if (hooks.onPitfallRecovered && analysis.recoveredPitfalls.length > 0) {
        for (const item of analysis.recoveredPitfalls) {
          const dedupeKey = `${request.runId}:${item.tool}`;
          if (seenRecoveries.has(dedupeKey)) continue;
          seenRecoveries.add(dedupeKey);
          if (seenRecoveries.size > 200) seenRecoveries.clear();
          void Promise.resolve(hooks.onPitfallRecovered(request.scope, item)).catch(() => undefined);
        }
      }
      const outbound = { ...request, messages };
      logComposition(outbound, binding.provider);
      return inner.generate(outbound, options).then(result => {
        if (binding.provider && result.usage?.source === "provider") {
          contextCalibration.observeRequest(binding.provider, outbound, result.usage.inputTokens);
        }
        selfCheck.afterCall(request, result);
        return result;
      });
    },
  };

  return { ...binding, gateway };
}
