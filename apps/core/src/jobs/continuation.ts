import type { TrustedScope } from "viper-engine";
import type { FollowupStore } from "../followups/store.js";
import type { JobManager } from "./manager.js";
import type { JobMeta, JobStartInput } from "./types.js";
import { JOB_TIMEOUT_DEFAULT_MS } from "../config/limits.js";

export const MAX_CONTINUE_CHARS = 3000;
/** The follow-up is stored before the job starts, due only after the job's own timeout: the fallback when a core restart loses the job. */
const FALLBACK_MARGIN_MS = 2 * 60_000;

export interface ContinuationContext { readonly followups: FollowupStore; readonly scope: TrustedScope }

function outcomeText(meta: JobMeta, prompt: string): string {
  const seconds = Math.round(((meta.endedAt ?? Date.now()) - meta.startedAt) / 1000);
  const exit = meta.exitCode === null || meta.exitCode === undefined ? "" : `, exit code ${meta.exitCode}`;
  return `Background job ${meta.id}${meta.label ? ` (${meta.label})` : ""} ended: ${meta.state}${exit}, after ${seconds} s. Read job_status first.\n${prompt}`;
}

/** Starts a job whose end wakes this conversation, so the current run does not have to stay open waiting for it. */
export async function startWithContinuation(jobs: JobManager, context: ContinuationContext, input: JobStartInput, continueWith: string, runId?: string) {
  const { followups, scope } = context;
  const prompt = continueWith.trim();
  const conversationId = runId ? await followups.wakeups.conversationOfRun(scope, runId) : undefined;
  const followup = await followups.create(scope, { conversationId,
    prompt: `A background job was started for this and its end was not observed (core restart?). Check job_list/job_status first.\n${prompt}`,
    delayMinutes: Math.ceil(((input.timeoutMs ?? JOB_TIMEOUT_DEFAULT_MS) + FALLBACK_MARGIN_MS) / 60_000) });
  let started;
  try { started = await jobs.start(input, followup.id); }
  catch (error) { await followups.cancel(scope, followup.id).catch(() => undefined); throw error; }
  const jobId = started.jobId;
  void jobs.finished(jobId).then(meta => followups.wakeups.expedite(scope, followup.id, outcomeText(meta, prompt)))
    .catch(error => console.log(JSON.stringify({ event: "job_continuation_failed", jobId, error: String(error).slice(0, 200) })));
  return { ...started, continuation: { followupId: followup.id },
    next: "This conversation continues by itself when the job ends. Finish other independent work, tell the user what is running, and end the run; do not wait with job_status." };
}

/** A run that already sees the final state does the rest itself: drop the wake-up so the work is not done twice. */
export async function settleContinuation(context: ContinuationContext | undefined, followupId: string | undefined, state: string) {
  if (!context || !followupId || state === "running") return {};
  const followup = await context.followups.wakeups.cancelPending(context.scope, followupId);
  return followup ? { continuationCancelled: "You have the outcome now, so the automatic continuation was cancelled. Do its work in this run: " + followup.prompt } : {};
}
