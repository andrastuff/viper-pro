import type { EngineModel, TrustedScope } from "viper-engine";
import { applySmartContext, type RecoveredPitfall } from "./smart-context.js";
import { sharedPrefixProbe } from "./prefix-probe.js";
import { placeRunContextAtRunStart, runContextPlacementEnabled, RUN_CONTEXT_ID, sharedRunContextMemory } from "./run-context-placement.js";
import { compactionStabilizerEnabled, sharedCompactionStabilizer } from "./compaction-stabilizer.js";
import { sharedSelfCheck } from "./self-check/gate.js";
import { addDynamicToolGuidance } from "./dynamic-guidance.js";
import { defuseToolOutput } from "./trusted-markers.js";

type Gateway = EngineModel["gateway"];
type ModelRequest = Parameters<Gateway["generate"]>[0];
type ModelCallOptions = Parameters<Gateway["generate"]>[1];

function placeContext(messages: ModelRequest["messages"]) {
  const enabled = runContextPlacementEnabled() && messages.some(message => message.role === "system" && message.id === RUN_CONTEXT_ID);
  return { messages: enabled ? placeRunContextAtRunStart(messages) : messages, memory: enabled ? sharedRunContextMemory : undefined };
}

export interface SmartGatewayHooks {
  /** No longer injected into the prompt: a list that changes between steps breaks prompt caching (file tools report dirtyFilesRemaining themselves). */
  readonly listDirtyFiles?: () => readonly string[];
  readonly onPitfallRecovered?: (scope: TrustedScope, pitfall: RecoveredPitfall) => Promise<void> | void;
}

/**
 * Wraps any EngineModel gateway so outbound requests get Smart Working Memory pruning (batched),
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
    generate: (request: ModelRequest, options?: ModelCallOptions) => {
      // First freeze the engine's compaction cut (it moves almost every step), then prune and place the run context on that stable list.
      const stable = compactionStabilizerEnabled() ? sharedCompactionStabilizer.apply(String(request.conversationId), request.messages) : request.messages;
      const smart = applySmartContext(stable);
      const analysis = smart.analysis;
      // Tool output is untrusted: defuse Viper's own markers in it before the real run-context and advice notes are added.
      const placed = placeContext(defuseToolOutput(smart.messages));
      const selfCheck = sharedSelfCheck();
      selfCheck.beforeCall(request, stable, analysis.steps);
      const messages = addDynamicToolGuidance(placed.messages, placed.memory);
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
      return inner.generate({ ...request, messages }, options).then(result => { selfCheck.afterCall(request, result); return result; });
    },
  };

  return { ...binding, gateway };
}
