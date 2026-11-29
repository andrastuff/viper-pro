import type { EngineModel, TrustedScope } from "viper-engine";
import { applySmartContext, type RecoveredPitfall } from "./smart-context.js";
import { sharedPrefixProbe } from "./prefix-probe.js";
import { placeRunContextAtRunStart, runContextPlacementEnabled } from "./run-context-placement.js";
import { compactionStabilizerEnabled, sharedCompactionStabilizer } from "./compaction-stabilizer.js";
import { compactConversationState, shouldCompactPreTurn } from "./compaction.js";
import { selectLazyToolSurface } from "../tools/tool-search.js";

const CORE_DIRECT_TOOLS = new Set([
  "os_file_read", "os_file_write", "os_file_edit", "os_grep", "os_code_outline",
  "os_directory_list", "os_project_check", "os_shell_exec", "sandbox_exec",
  "python_execute", "workspace_briefing", "project_memory_search", "artifact_publish",
  "progress_update", "viper_status", "skill_list", "skill_read", "skill_execute",
]);

type Gateway = EngineModel["gateway"];
type ModelRequest = Parameters<Gateway["generate"]>[0];
type ModelCallOptions = Parameters<Gateway["generate"]>[1];

export interface SmartGatewayHooks {
  /** No longer injected into the prompt: a list that changes between steps breaks prompt caching (file tools report dirtyFilesRemaining themselves). */
  readonly listDirtyFiles?: () => readonly string[];
  readonly onPitfallRecovered?: (scope: TrustedScope, pitfall: RecoveredPitfall) => Promise<void> | void;
  readonly contextWindow?: number;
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
      const stabilized = compactionStabilizerEnabled() ? sharedCompactionStabilizer.apply(String(request.conversationId), request.messages) : request.messages;
      const estimatedTokens = Math.ceil(JSON.stringify(stabilized).length / 4);
      const stable = shouldCompactPreTurn({ estimatedTokens, contextWindow: hooks.contextWindow ?? 200_000 })
        ? compactConversationState(stabilized).messages
        : stabilized;
      const smart = applySmartContext(stable);
      const analysis = smart.analysis;
      const messages = runContextPlacementEnabled() ? placeRunContextAtRunStart(smart.messages) : smart.messages;
      const surface = selectLazyToolSurface(request.tools.map((t) => t.name), CORE_DIRECT_TOOLS, 25);
      const tools = surface.lazyActive
        ? request.tools.filter((t) => surface.direct.includes(t.name))
        : request.tools;
      try { sharedPrefixProbe.observe(String(request.runId), String(request.modelCallId), messages, tools); } catch { /* diagnostics must never break a model call */ }
      if (hooks.onPitfallRecovered && analysis.recoveredPitfalls.length > 0) {
        for (const item of analysis.recoveredPitfalls) {
          const dedupeKey = `${request.runId}:${item.tool}`;
          if (seenRecoveries.has(dedupeKey)) continue;
          seenRecoveries.add(dedupeKey);
          if (seenRecoveries.size > 200) seenRecoveries.clear();
          void Promise.resolve(hooks.onPitfallRecovered(request.scope, item)).catch(() => undefined);
        }
      }
      return inner.generate({ ...request, messages, tools }, options);
    },
  };

  return { ...binding, gateway };
}
