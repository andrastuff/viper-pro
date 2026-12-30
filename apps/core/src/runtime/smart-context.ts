import type { AssistantMessage, Message, ToolCall, ToolResultMessage } from "viper-engine";
import {
  collectRecoveredPitfalls,
  detectThrashing,
  thrashingTimeline,
  normalizedPath,
  type RecoveredPitfall,
  type ToolStepRecord,
} from "./thrashing-guard.js";
import { baseToolName } from "./thrashing-guard.js";
import { FILE_WRITE_TOOLS, clearExecutedScript, clearVerified, findSupersededReadsAndDirty, isTrackableCodeFile, isVerificationCommand } from "./supersede.js";
import { readLoopNotes } from "./read-loop.js";
import { dedupeRepeatedObservations, hasProjectedObservations, observationDedupeEnabled, originalObservation } from "./observation-dedupe.js";

export type { RecoveredPitfall, ToolStepRecord };

export interface ContextAnalysis {
  readonly steps: readonly ToolStepRecord[];
  readonly supersededByMsgIndex: ReadonlyMap<number, string>;
  readonly dirtyFiles: readonly string[];
  readonly thrashingAlert?: string | undefined;
  readonly recoveredPitfalls: readonly RecoveredPitfall[];
}

function blockText(block: Message["content"][number]): string[] {
  if (block.type === "text") return [block.text];
  if (block.type === "json") return [JSON.stringify(block.data)];
  return [];
}

function messageText(msg: Message): string {
  return msg.content.flatMap(blockText).join("\n");
}

function jsonRecordFailure(data: unknown): boolean {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  const rec = data as Record<string, unknown>;
  if (rec.ok === false) return true;
  return typeof rec.exitCode === "number" && rec.exitCode !== 0;
}

function isLogicalFailure(msg: ToolResultMessage, text: string): boolean {
  if (msg.outcome === "error") return true;
  const jsonBlocks = msg.content.filter(b => b.type === "json");
  if (jsonBlocks.length > 0) return jsonBlocks.some(b => jsonRecordFailure(b.data));
  if (/"ok"\s*:\s*false/.test(text)) return true;
  const match = /"exitCode"\s*:\s*(\d+)/.exec(text);
  return match !== null && Number(match[1]) !== 0;
}

function pairToolSteps(messages: readonly Message[]): ToolStepRecord[] {
  const pending = new Map<string, ToolCall>();
  const steps: ToolStepRecord[] = [];
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i]!;
    if (msg.role === "assistant") {
      for (const call of (msg as AssistantMessage).toolCalls ?? []) pending.set(call.id, call);
      continue;
    }
    if (msg.role !== "tool") continue;
    const call = pending.get(msg.toolCallId);
    if (!call) continue;
    pending.delete(msg.toolCallId);
    const result = originalObservation(msg);
    const text = messageText(result);
    steps.push({ callIndex: steps.length + 1, msgIndex: i, call, result, text, logicalOk: !isLogicalFailure(result, text) });
  }
  return steps;
}

/** Analyzes tool steps in the conversation for supersede pruning, dirty files, thrashing loops, and recoveries. */
export function analyzeMessageHistory(messages: readonly Message[]): ContextAnalysis {
  const steps = pairToolSteps(messages);
  const { superseded, dirtyFiles } = findSupersededReadsAndDirty(steps);
  const thrashingAlert = detectThrashing(steps);
  return {
    steps,
    supersededByMsgIndex: superseded,
    dirtyFiles,
    ...(thrashingAlert ? { thrashingAlert } : {}),
    recoveredPitfalls: collectRecoveredPitfalls(steps),
  };
}

/** Files with code edits not yet followed by a passing check, after each step (same rules as findSupersededReadsAndDirty). */
function dirtyTimeline(steps: readonly ToolStepRecord[]): string[][] {
  const dirty = new Set<string>();
  return steps.map(step => {
    if (isVerificationCommand(step)) clearVerified(dirty, step);
    clearExecutedScript(dirty, step);
    const file = normalizedPath(step.call.arguments.path);
    if (file && step.logicalOk && FILE_WRITE_TOOLS.has(baseToolName(step.call.name)) && isTrackableCodeFile(file)) dirty.add(file);
    return [...dirty];
  });
}

function formatDirtySummary(dirty: readonly string[]): string {
  return dirty.length <= 3 ? dirty.join(", ") : `${dirty.slice(0, 3).join(", ")} (+${dirty.length - 3} lainnya)`;
}

function partialCheck(step: ToolStepRecord, before: readonly string[] | undefined, after: readonly string[]) {
  return after.length > 0 && after.length < (before?.length ?? 0) && baseToolName(step.call.name) === "os_project_check";
}

/**
 * Steering notes keyed by the message index of the tool result that triggered them. A note exists only when the state CHANGED at
 * that step (new dirty set, new thrashing alert), and depends only on the history up to that step, so the message never changes again.
 */
function steeringNotes(steps: readonly ToolStepRecord[]): Map<number, string> {
  const timeline = dirtyTimeline(steps);
  const rereads = readLoopNotes(steps);
  const alerts = thrashingTimeline(steps);
  const notes = new Map<number, string>();
  let hadDirty = false;
  let lastAlert: string | undefined;
  let stepsSinceDirty = 0;
  steps.forEach((step, index) => {
    const parts: string[] = [];
    const dirty = timeline[index]!;
    if (dirty.length > 0 && !hadDirty) {
      parts.push(`[VERIFICATION PENDING] ${dirty.length} code file(s) changed since the last check (${formatDirtySummary(dirty)}). Run os_project_check once the edit series is done.`);
      stepsSinceDirty = 0;
    } else if (partialCheck(step, timeline[index - 1], dirty)) {
      parts.push("[VERIFICATION PENDING] Outside the checked directory: " + formatDirtySummary(dirty) + ". Check these files before finishing.");
      stepsSinceDirty = 3; // This more precise note replaces the delayed guard.
    } else if (dirty.length > 0) {
      stepsSinceDirty++;
      // Once per dirty episode: repeating it every few steps pushed weaker models into checks mid-edit.
      if (stepsSinceDirty === 3) {
        parts.push(`[DIRTY-FILE GUARD] ${dirty.length} code file(s) still unverified (${formatDirtySummary(dirty)}). Run os_project_check before finishing the task.`);
      }
    } else {
      stepsSinceDirty = 0;
    }
    hadDirty = dirty.length > 0;
    const alert = alerts[index];
    if (alert && alert !== lastAlert) parts.push(`[THRASHING GUARD] ${alert}`);
    lastAlert = alert;
    const reread = rereads.get(index);
    if (reread) parts.push(reread);
    if (parts.length > 0) notes.set(step.msgIndex, parts.join("\n"));
  });
  return notes;
}

function withNote(msg: Message, note: string): Message {
  return { ...msg, content: [...msg.content, { type: "text", text: `\n${note}` }] } as Message;
}

/** The engine fits this projection before compacting the original history. */
export function projectRepeatedObservations(messages: readonly Message[]): readonly Message[] {
  return observationDedupeEnabled() && !hasProjectedObservations(messages) ? dedupeRepeatedObservations(messages, pairToolSteps(messages)) : messages;
}

/** Keep unique observations and attach stable steering notes to the steps that caused them. */
export function applySmartContext(messages: readonly Message[]): { readonly messages: readonly Message[]; readonly analysis: ContextAnalysis } {
  const analysis = analyzeMessageHistory(messages);
  const projected = observationDedupeEnabled() && !hasProjectedObservations(messages) ? dedupeRepeatedObservations(messages, analysis.steps) : messages;
  const notes = steeringNotes(analysis.steps);
  const annotated = notes.size === 0 ? projected : projected.map((msg, idx) => (notes.has(idx) ? withNote(msg, notes.get(idx)!) : msg));
  return { messages: annotated, analysis };
}
