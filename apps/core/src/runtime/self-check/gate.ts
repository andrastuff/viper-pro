import path from "node:path";
import type { Message, TrustedScope } from "viper-engine";
import { scopeKey as keyOf } from "../../workspace/access.js";
import type { ToolStepRecord } from "../thrashing-guard.js";
import { AnomalyLedger, type Anomaly } from "./ledger.js";
import { cacheRewrite, modelFailure, readLoop, runBurn, toolFailures, type CallUsage, type Finding } from "./detectors.js";

/**
 * Self-check gate: Viper notices when something about ITSELF is not normal and says so.
 * - In the run: a new anomaly is attached once, as a [SELF-CHECK] note, to the newest tool result. The note is remembered per
 *   message id and re-attached byte-identically on every later request, so the provider prompt cache is never broken by it.
 * - Across runs: anomalies no run was told about yet go into the NEXT run's per-run context (moved into that run's prompt by
 *   run-context placement, also cache-safe), so run 3 hears about the tool errors of run 1 and the token leak of run 2.
 * - For audit: everything stays in .viper/state/anomalies.json. Fixing Viper itself is never automatic: the notes ask the
 *   agent to report and to change its approach; changes to the system need the user's approval.
 * Off with VIPER_SELF_CHECK=off.
 */
interface RunState { calls: number; inputTotal: number; pending: Anomaly[]; readonly notes: Map<string, string> }
interface CallRequest { readonly runId: unknown; readonly scope: TrustedScope }
type CallResult = { readonly ok: true; readonly usage: CallUsage } | { readonly ok: false; readonly error: { readonly code: string } };

const MAX_RUNS = 100;

export function selfCheckEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.VIPER_SELF_CHECK?.trim().toLowerCase() !== "off";
}

export function inRunNote(anomalies: readonly Anomaly[]): string {
  return ["[SELF-CHECK] Viper mendeteksi ketidakwajaran pada dirinya sendiri selama run ini:",
    ...anomalies.map(item => `- ${item.summary}`),
    "Jika ini menghambat tugas, tangani dulu: perbaiki penyebabnya atau ubah pendekatan, jangan mengulang hal yang sama. "
    + "Di akhir jawaban, cantumkan bagian singkat \"Ketidakwajaran\" berisi temuan ini agar bisa diaudit."].join("\n");
}

export function nextRunNotice(anomalies: readonly Anomaly[]): string {
  return ["[SELF-CHECK] Run sebelumnya mencatat ketidakwajaran yang belum dilaporkan ke pengguna:",
    ...anomalies.map(item => `- ${item.at.slice(0, 16).replace("T", " ")} UTC, ${item.kind}${item.severity === "critical" ? " (kritis)" : ""}: ${item.summary}`),
    "Sampaikan singkat ke pengguna bersama jawabanmu dan tawarkan audit (self_check_list, selidiki dengan viper_usage, tutup dengan self_check_resolve). "
    + "Perbaikan pada sistem Viper sendiri hanya dengan persetujuan pengguna."].join("\n");
}

function withText(message: Message, text: string): Message {
  return { ...message, content: [...message.content, { type: "text", text: `\n${text}` }] } as Message;
}

/** Index of the message that started the current run: tool steps before it belong to earlier runs. */
function runStart(messages: readonly Message[]): number {
  for (let index = messages.length - 1; index >= 0; index--) if (messages[index]!.role === "user") return index;
  return -1;
}

export class SelfCheckGate {
  private readonly runs = new Map<string, RunState>();

  constructor(readonly ledger: AnomalyLedger = new AnomalyLedger(), private readonly enabled = selfCheckEnabled()) {}

  /** History-based detection, then the run's notes attached to the outbound messages (stable per message id). */
  beforeCall(request: CallRequest, analyzed: readonly Message[], steps: readonly ToolStepRecord[], outbound: readonly Message[]): readonly Message[] {
    if (!this.enabled) return outbound;
    const state = this.state(String(request.runId));
    const start = runStart(analyzed);
    const current = steps.filter(step => step.msgIndex > start);
    for (const finding of [toolFailures(current), readLoop(current)]) if (finding) this.add(state, request, finding);
    const last = outbound.at(-1);
    if (state.pending.length > 0 && last?.role === "tool" && !state.notes.has(String(last.id))) {
      state.notes.set(String(last.id), inRunNote(state.pending));
      state.pending = [];
    }
    if (state.notes.size === 0) return outbound;
    return outbound.map(message => { const note = state.notes.get(String(message.id)); return note === undefined ? message : withText(message, note); });
  }

  /** Usage- and failure-based detection on what the provider returned. Never throws. */
  afterCall(request: CallRequest, result: CallResult): void {
    if (!this.enabled) return;
    try {
      const state = this.state(String(request.runId));
      const callIndex = state.calls++;
      const findings: (Finding | undefined)[] = [];
      if (!result.ok) findings.push(modelFailure(result.error.code));
      else {
        const previous = state.inputTotal;
        state.inputTotal += result.usage.inputTokens ?? 0;
        findings.push(cacheRewrite(callIndex, result.usage), runBurn(state.inputTotal, previous));
      }
      for (const finding of findings) if (finding) this.add(state, request, finding);
    } catch { /* self-check must never break a model call */ }
  }

  /** Text for the per-run context of a new run: anomalies of earlier runs nobody was told about. Marks them notified. */
  runContextNotice(scope: TrustedScope): string | undefined {
    if (!this.enabled) return undefined;
    const pending = this.ledger.takeUnnotified(keyOf(scope));
    return pending.length > 0 ? nextRunNotice(pending) : undefined;
  }

  private add(state: RunState, request: CallRequest, finding: Finding) {
    const stored = this.ledger.record({ ...finding, scopeKey: keyOf(request.scope), runId: String(request.runId) });
    if (!stored) return;
    state.pending.push(stored);
    console.warn(JSON.stringify({ event: "viper_self_check", runId: stored.runId, kind: stored.kind, severity: stored.severity, summary: stored.summary }));
  }

  private state(runId: string): RunState {
    let state = this.runs.get(runId);
    if (!state) {
      state = { calls: 0, inputTotal: 0, pending: [], notes: new Map() };
      this.runs.set(runId, state);
      while (this.runs.size > MAX_RUNS) this.runs.delete(this.runs.keys().next().value as string);
    }
    return state;
  }
}

let shared = new SelfCheckGate();
export function sharedSelfCheck(): SelfCheckGate { return shared; }
/** Called once at startup: persists the ledger under <workspaceRoot>/.viper/state/anomalies.json. */
export function configureSelfCheck(workspaceRoot: string): SelfCheckGate {
  shared = new SelfCheckGate(new AnomalyLedger(path.join(workspaceRoot, ".viper", "state", "anomalies.json")));
  return shared;
}
