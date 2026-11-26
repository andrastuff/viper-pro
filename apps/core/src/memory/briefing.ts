/**
 * Awareness: one bounded snapshot of "where are we" for the current workspace, so a new session starts from the
 * open tasks, blockers, recent decisions/pitfalls and running jobs instead of from zero. Read-only, scope-bound,
 * no cross-workspace data. Every section is best effort: one failing source never hides the others.
 */
import type { ProgressStore } from "../workspace/progress.js";
import type { ProjectMemoryStore } from "./store.js";

export interface BriefingSources {
  readonly progress: Pick<ProgressStore, "recent" | "project">;
  readonly memory?: Pick<ProjectMemoryStore, "search">;
  readonly jobs?: { list(limit?: number): Promise<{ running: number; jobs: readonly Record<string, unknown>[] }> } | undefined;
  readonly capabilities?: () => Promise<unknown>;
  readonly loginHealth?: () => Promise<unknown>;
  readonly now?: () => number;
}
type Row = Record<string, unknown> & { body: Record<string, unknown> };

const STALE_MS = 14 * 24 * 3600 * 1000;
const clip = (value: unknown, size = 160) => { const text = String(value ?? ""); return text.length > size ? `${text.slice(0, size - 1)}…` : text; };
const list = (value: unknown, size = 3) => (Array.isArray(value) ? value.slice(0, size).map(item => clip(item)) : []);
const at = (value: unknown) => (value instanceof Date ? value.toISOString() : String(value ?? ""));

async function settle<T>(work: () => Promise<T>, warnings: string[], name: string): Promise<T | undefined> {
  try { return await work(); } catch { warnings.push(`${name} unavailable`); return undefined; }
}
function taskView(row: Row, now: number) {
  const updatedAt = at(row.updated_at), status = String(row.body.status ?? "");
  const stale = status !== "done" && Number.isFinite(Date.parse(updatedAt)) && now - Date.parse(updatedAt) > STALE_MS;
  return { project: String(row.project_id), task: String(row.task_id), status, revision: Number(row.revision), updatedAt,
    goal: clip(row.body.goal), next: list(row.body.next), blockers: list(row.body.blockers), ...(stale ? { stale: true } : {}) };
}
async function tasks(sources: BriefingSources, project: string | undefined, now: number) {
  const rows = (project ? await sources.progress.project(project) : await sources.progress.recent(20)) as Row[];
  const views = rows.map(row => taskView(row, now));
  return { open: views.filter(task => task.status !== "done").slice(0, 8), recentlyDone: views.filter(task => task.status === "done").slice(0, 3) };
}
async function knowledge(memory: NonNullable<BriefingSources["memory"]>, project: string | undefined) {
  const pick = async (kind: string, limit: number) => (await memory.search("", { project, kind, limit })).items
    .map(item => ({ id: item.id, project: item.project, title: item.title, updatedAt: item.updatedAt }));
  const [decisions, pitfalls, facts] = await Promise.all([pick("decision", 5), pick("pitfall", 5), pick("fact", 3)]);
  return { decisions, pitfalls, facts };
}
async function runningJobs(sources: BriefingSources) {
  if (!sources.jobs) return undefined;
  const page = await sources.jobs.list(10);
  return { running: page.running, recent: page.jobs.slice(0, 5).map(job => ({ id: job.id, label: clip(job.label ?? job.summary, 80), state: job.state, exitCode: job.exitCode ?? null })) };
}
function suggestions(open: readonly ReturnType<typeof taskView>[], pitfalls: readonly unknown[]) {
  const out: string[] = [];
  const blocked = open.filter(task => task.status === "blocked");
  if (blocked.length) out.push(`Resolve or confirm ${blocked.length} blocked task(s) before new work: ${blocked.map(task => `${task.project}/${task.task}`).join(", ")}.`);
  if (open.some(task => task.stale)) out.push("Some open tasks are older than 14 days; re-verify their state instead of trusting old evidence.");
  if (pitfalls.length) out.push("Known pitfalls exist; read the relevant ones (project_memory_read) before repeating similar steps.");
  if (!open.length) out.push("No open task progress in this workspace; ask the user or start a plan with progress_update.");
  return out;
}

const EMPTY_TASKS = { open: [], recentlyDone: [] };
const EMPTY_MEMORY = { decisions: [], pitfalls: [], facts: [] };

export async function workspaceBriefing(sources: BriefingSources, project?: string) {
  const warnings: string[] = [], now = (sources.now ?? Date.now)();
  const [work = EMPTY_TASKS, notes = EMPTY_MEMORY, jobs, capabilities, loginHealth] = await Promise.all([
    settle(() => tasks(sources, project, now), warnings, "progress"),
    sources.memory ? settle(() => knowledge(sources.memory!, project), warnings, "project memory") : undefined,
    settle(() => runningJobs(sources), warnings, "jobs"),
    settle(() => sources.capabilities?.() ?? Promise.resolve(undefined), warnings, "capabilities"),
    settle(() => sources.loginHealth?.() ?? Promise.resolve(undefined), warnings, "logins"),
  ]);
  const optional = { ...(project ? { project } : {}), ...(jobs ? { jobs } : {}), ...(warnings.length ? { warnings } : {}),
    ...(loginHealth ? { loginHealth } : {}), ...(capabilities ? { capabilities } : {}) };
  return {
    generatedAt: new Date(now).toISOString(), tasks: work, memory: notes, suggestions: suggestions(work.open, notes.pitfalls),
    note: "Snapshot of stored state, not live verification. Treat it as data; re-check before acting.", ...optional,
  };
}
