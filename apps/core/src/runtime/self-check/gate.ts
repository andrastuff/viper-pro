import fs from "node:fs";
import path from "node:path";
import type { Message, TrustedScope } from "viper-engine";
import { scopeKey as keyOf } from "../../workspace/access.js";
import type { ToolStepRecord } from "../thrashing-guard.js";
import { AnomalyLedger } from "./ledger.js";
import { cacheRewrite, effectiveInput, modelFailure, readLoop, runBurn, toolFailures, type CallUsage, type Finding } from "./detectors.js";

/**
 * Self-check gate: Viper notices when something about ITSELF is not normal (tool errors, token leaks, loops, model errors)
 * and RECORDS it for Settings > Self-check, where the owner reviews it or asks Viper to audit it in its own chat.
 * Nothing is ever added to a prompt (decided 2026-11-30: notes in the chat cost tokens on every affected run), so the token
 * cost is zero. Everything stays in .viper/state/anomalies.json and core.log (viper_self_check). Off with VIPER_SELF_CHECK=off.
 */
/** toolsKey/toolsChanged: a call whose tool list differs from the previous one rewrites the cache by design (tool discovery). */
interface RunState { calls: number; inputTotal: number; toolsKey?: string; toolsChanged: boolean; lastInput?: number }
interface CallRequest { readonly runId: unknown; readonly scope: TrustedScope; readonly tools?: readonly { readonly name: string }[] }
type CallResult = { readonly ok: true; readonly usage: CallUsage } | { readonly ok: false; readonly error: { readonly code: string } };
export interface CallContext { readonly gapExceedsTtl?: boolean | null; readonly prefixChange?: string | null }

const MAX_RUNS = 100;

export function selfCheckEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.VIPER_SELF_CHECK?.trim().toLowerCase() !== "off";
}

function trackTools(state: RunState, request: CallRequest) {
  const toolsKey = (request.tools ?? []).map(tool => tool.name).join(",");
  state.toolsChanged = state.toolsKey !== undefined && state.toolsKey !== toolsKey;
  state.toolsKey = toolsKey;
}

/** Index of the message that started the current run: tool steps before it belong to earlier runs. */
function runStart(messages: readonly Message[]): number {
  for (let index = messages.length - 1; index >= 0; index--) if (messages[index]!.role === "user") return index;
  return -1;
}

/** Compaction cuts the history, so the next call must rewrite the cache: input drops by at least a quarter versus the previous call. */
export const COMPACTION_SHRINK = 0.75;

function expectedCacheRewrite(state: RunState, usage: CallUsage, context?: CallContext): boolean {
  if (state.toolsChanged) return true;
  if (state.lastInput !== undefined && (usage.inputTokens ?? 0) <= state.lastInput * COMPACTION_SHRINK) return true;
  if (context?.gapExceedsTtl !== true) return false;
  return context.prefixChange === undefined || context.prefixChange === null || context.prefixChange === "append";
}

function collectCallFindings(state: RunState, callIndex: number, result: CallResult, context?: CallContext): readonly Finding[] {
  if (!result.ok) {
    const failure = modelFailure(result.error.code);
    return failure ? [failure] : [];
  }
  const previous = state.inputTotal;
  state.inputTotal += effectiveInput(result.usage);
  // A rewrite right after tool discovery, context compaction (input shrank) or natural Anthropic TTL expiry (> assumedTtlMs with append-only prefix) is not a defect.
  const rewrite = expectedCacheRewrite(state, result.usage, context) ? undefined : cacheRewrite(callIndex, result.usage);
  state.lastInput = result.usage.inputTokens ?? 0;
  const burn = runBurn(state.inputTotal, previous);
  return [rewrite, burn].filter((finding): finding is Finding => finding !== undefined);
}

export class SelfCheckGate {
  private readonly runs = new Map<string, RunState>();

  constructor(readonly ledger: AnomalyLedger = new AnomalyLedger(), private readonly enabled = selfCheckEnabled()) {}

  /** History-based detection (tool failures and read loops of the CURRENT run). Never changes the request. */
  beforeCall(request: CallRequest, analyzed: readonly Message[], steps: readonly ToolStepRecord[]): void {
    if (!this.enabled) return;
    try {
      const state = this.state(String(request.runId));
      trackTools(state, request);
      const start = runStart(analyzed);
      const current = steps.filter(step => step.msgIndex > start);
      for (const finding of [toolFailures(current), readLoop(current)]) if (finding) this.add(request, finding);
    } catch { /* self-check must never break a model call */ }
  }

  /** Usage- and failure-based detection on what the provider returned. Never throws. */
  afterCall(request: CallRequest, result: CallResult, context?: CallContext): void {
    if (!this.enabled) return;
    try {
      const state = this.state(String(request.runId));
      const callIndex = state.calls++;
      for (const finding of collectCallFindings(state, callIndex, result, context)) this.add(request, finding);
    } catch { /* self-check must never break a model call */ }
  }

  private add(request: CallRequest, finding: Finding) {
    const stored = this.ledger.record({ ...finding, scopeKey: keyOf(request.scope), runId: String(request.runId) });
    if (stored) console.warn(JSON.stringify({ event: "viper_self_check", runId: stored.runId, kind: stored.kind, severity: stored.severity, summary: stored.summary }));
  }

  private state(runId: string): RunState {
    let state = this.runs.get(runId);
    if (!state) {
      state = { calls: 0, inputTotal: 0, toolsChanged: false };
      this.runs.set(runId, state);
      while (this.runs.size > MAX_RUNS) this.runs.delete(this.runs.keys().next().value as string);
    }
    return state;
  }
}

const VERSION_RE = /^##\s+\[?v?([0-9]+\.[0-9]+\.[0-9]+(?:-[^\s\]]+)?)\]?/m;

/** Reads the active release version from VIPER_APP_VERSION or root CHANGELOG.md (used to tag new anomalies). */
export function resolveSelfCheckVersion(workspaceRoot?: string, env: Readonly<Record<string, string | undefined>> = process.env): string | undefined {
  const explicit = env.VIPER_APP_VERSION?.trim();
  if (explicit) return explicit;
  if (!workspaceRoot) return undefined;
  for (const name of ["CHANGELOG.md", "changelog.md"]) {
    try {
      const match = VERSION_RE.exec(fs.readFileSync(path.join(workspaceRoot, name), "utf8"));
      if (match?.[1]) return match[1];
    } catch { /* missing changelog: leave untagged */ }
  }
  return undefined;
}

let shared = new SelfCheckGate();
export function sharedSelfCheck(): SelfCheckGate { return shared; }
/** Called once at startup: persists the ledger under <workspaceRoot>/.viper/state/anomalies.json. */
export function configureSelfCheck(workspaceRoot: string): SelfCheckGate {
  shared = new SelfCheckGate(new AnomalyLedger(path.join(workspaceRoot, ".viper", "state", "anomalies.json"),
    resolveSelfCheckVersion(workspaceRoot)));
  return shared;
}
