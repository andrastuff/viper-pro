import { createHash } from "node:crypto";
import type { TrustedScope } from "viper-engine";
import { pitfallCandidates, reliability, type LedgerRow } from "../learning/candidates.js";
import { behaviorHintLine, type BehaviorReport } from "../learning/behavior.js";
import type { ProjectMemoryStore } from "../memory/store.js";
import type { ProcedureBank } from "../procedures/bank.js";
import { searchRelevantSkills } from "../skills/search.js";
import type { SkillSummary } from "../skills/types.js";
import type { ProgressStore } from "../workspace/progress.js";
import { isAutoPitfallMemoryEnabled } from "./optimization-settings.js";
import { ERROR_CODES, type ErrorCode } from "../server/error-taxonomy.js";

export interface ProactiveSources {
  readonly progress?: Pick<ProgressStore, "recent">;
  readonly memory?: Pick<ProjectMemoryStore, "search" | "save">;
  readonly procedures?: Pick<ProcedureBank, "search">;
  readonly listSkills?: () => Promise<readonly SkillSummary[]>;
  readonly recommendSkills?: (prompt: string, previous?: string) => Promise<readonly Pick<SkillSummary, "name" | "description">[]>;
  readonly readLedger?: (days: number) => Promise<LedgerRow[]>;
  readonly readCodeMap?: () => string | undefined;
  readonly readBehavior?: () => Promise<BehaviorReport>;
}

interface HistoryTextMessage {
  readonly role: string;
  readonly content: readonly { readonly type: string; readonly text?: string }[];
}

const MAX_CONTEXT_CHARS = 1500;
const GREETING = /^(hi|hai|halo|hello|hey|ok|oke|sip|test|tes|makasih|thanks|lanjut)$/i;
const CODE_QUERY = /\b(?:kode|code|bug|error|fix|perbaiki|refactor|edit|ubah|ts|tsx|js|jsx|fungsi|function|file|import|modul|class|type|interface|build|test|referensi|definisi|dependensi|compile|typecheck|gagal|fail|lanjut|coba lagi)\b/i;

const clip = (text: string, limit = 140) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat;
};

/** Extracts the latest non-trivial user prompt text for memory/procedure retrieval. */
export function extractPromptQuery(history: readonly HistoryTextMessage[]): string {
  const recent = recentUserTexts(history);
  const latest = recent.at(-1) ?? "";
  if (latest.length < 4 || GREETING.test(latest)) return "";
  return recent.join(" ").slice(0, 240);
}

function recentUserTexts(history: readonly HistoryTextMessage[]) {
  return history.filter(msg => msg.role === "user").slice(-2)
    .map(msg => msg.content.flatMap(b => b.type === "text" && b.text ? [b.text] : []).join(" ").trim())
    .filter(Boolean);
}

const STALE_TASK_MS = 7 * 24 * 3600 * 1000;

async function taskLines(progress: NonNullable<ProactiveSources["progress"]>): Promise<string[]> {
  const rows = await progress.recent(8) as readonly (Record<string, unknown> & { body: Record<string, unknown>; updated_at?: unknown })[];
  const cutoff = Date.now() - STALE_TASK_MS;
  return rows
    .filter(row => {
      const status = row.body?.status;
      if (status !== "blocked" && status !== "working" && status !== "in_progress") return false;
      const updated = row.updated_at ? Date.parse(String(row.updated_at)) : NaN;
      return !Number.isFinite(updated) || updated >= cutoff;
    })
    .slice(0, 3)
    .map(row => `- [task:${String(row.body.status)}] ${String(row.project_id)}/${String(row.task_id)}: ${clip(String(row.body.goal ?? ""), 100)}`);
}

async function memoryLines(memory: NonNullable<ProactiveSources["memory"]>, query: string, platform = process.platform): Promise<string[]> {
  const res = await memory.search(query, { limit: 6 });
  const now = Date.now();
  // A lesson about another OS (e.g. "PowerShell runtime" on a Linux host) only costs tokens and attention.
  const otherOs = platform === "win32" ? /\b(?:bash|systemd|linux|ubuntu)\b/i : /\b(?:powershell|windows)\b/i;
  const active = res.items.filter(item => (!item.expiresAt || Date.parse(item.expiresAt) > now) && !otherOs.test(item.title));
  const prioritized = [...active].sort((a, b) => {
    const pitfallDiff = Number(b.kind === "pitfall") - Number(a.kind === "pitfall");
    if (pitfallDiff !== 0) return pitfallDiff;
    return Number(!b.title.startsWith("Auto-pitfall:")) - Number(!a.title.startsWith("Auto-pitfall:"));
  });
  return prioritized.slice(0, 3)
    .map(item => `- [memori:${item.kind}] ${clip(item.title, 60)}: ${clip(item.snippet, 110)}`);
}

async function procedureLines(procedures: NonNullable<ProactiveSources["procedures"]>, scope: TrustedScope, query: string): Promise<string[]> {
  const res = await procedures.search(scope, query);
  return res.items.slice(0, 2)
    .map(item => `- [prosedur] ${clip(item.title, 70)} (kapan: ${clip(item.when, 70)})`);
}

async function skillLines(sources: ProactiveSources, history: readonly HistoryTextMessage[], query: string): Promise<string[]> {
  const recent = recentUserTexts(history);
  const skills = sources.recommendSkills
    ? await sources.recommendSkills(recent.at(-1) ?? "", recent.at(-2))
    : searchRelevantSkills(await sources.listSkills?.() ?? [], query, 2);
  return skills
    .map(skill => `- [skill] ${skill.name}: ${clip(skill.description, 100)} (use skill_read("${skill.name}") if relevant)`);
}

async function ledgerLines(readLedger: NonNullable<ProactiveSources["readLedger"]>): Promise<string[]> {
  const rows = await readLedger(14);
  const lines: string[] = [];
  for (const item of reliability(rows, 4, 4).filter(entry => entry.failureRate >= 0.4).slice(0, 2)) {
    lines.push(`- [ledger] Tool ${item.tool} fails often (${Math.round(item.failureRate * 100)}% of ${item.calls} calls).`);
  }
  for (const p of pitfallCandidates(rows, 2)) {
    lines.push(`- [ledger] Tool ${p.tool} failed then recovered in the last ${p.recoveredRuns} runs; check its arguments before calling.`);
  }
  return lines.slice(0, 2);
}

function settled<T>(promise: Promise<T>): Promise<T | []> {
  return promise.catch(() => [] as unknown as T);
}

const PREFERENCE_QUERY = /\b(preferensi|kebiasaan|behavior|ingat|pelajari|memori|memory)\b/i;

/**
 * The preference hint appears only on the first user message of a chat or when the user talks about preferences,
 * so it does not repeat every turn; the report itself is cached for 30 minutes per user.
 */
async function behaviorLines(readBehavior: NonNullable<ProactiveSources["readBehavior"]>, history: readonly HistoryTextMessage[],
  query: string): Promise<string[]> {
  const firstTurn = history.filter(message => message.role === "user").length <= 1;
  if (!firstTurn && !PREFERENCE_QUERY.test(query)) return [];
  const line = behaviorHintLine(await readBehavior());
  return line ? [line] : [];
}

function codeMapLines(readCodeMap: ProactiveSources["readCodeMap"], query: string): string[] {
  const line = readCodeMap && CODE_QUERY.test(query) ? readCodeMap() : undefined;
  return line ? [line] : [];
}

/**
 * Builds a bounded proactive context block (active tasks, relevant pitfalls/decisions, procedures, ledger warnings)
 * for injection into the per-run dynamic system message without busting the static system prompt cache.
 */
export async function buildProactiveContext(
  sources: ProactiveSources,
  scope: TrustedScope,
  history: readonly HistoryTextMessage[],
): Promise<string | undefined> {
  const query = extractPromptQuery(history);
  if (!query) return undefined;
  const [tasks, memories, procs, skills, ledger, behavior] = await Promise.all([
    sources.progress ? settled(taskLines(sources.progress)) : Promise.resolve([]),
    sources.memory ? settled(memoryLines(sources.memory, query)) : Promise.resolve([]),
    sources.procedures ? settled(procedureLines(sources.procedures, scope, query)) : Promise.resolve([]),
    settled(skillLines(sources, history, query)),
    sources.readLedger ? settled(ledgerLines(sources.readLedger)) : Promise.resolve([]),
    sources.readBehavior ? settled(behaviorLines(sources.readBehavior, history, query)) : Promise.resolve([]),
  ]);
  const lines = [...skills, ...tasks, ...memories, ...procs, ...ledger, ...behavior, ...codeMapLines(sources.readCodeMap, query)];
  if (!lines.length) return undefined;
  const header = "PROACTIVE CONTEXT (workspace notes; re-verify before acting):";
  const body = `${header}\n${lines.join("\n")}`;
  return body.length > MAX_CONTEXT_CHARS ? `${body.slice(0, MAX_CONTEXT_CHARS - 1)}…` : body;
}

const SECRET_TEXT = /(api[_-]?key|secret|password|passwd|token)\s*[:=]\s*\S{8,}|-----BEGIN [A-Z ]*PRIVATE KEY|\b(sk|ghp|xox[bp]|vps)_[A-Za-z0-9]{16,}/i;
/**
 * Errors that teach nothing reusable. Measured on pro.db (2026-12-05): 22 auto-pitfalls, most were one of these.
 * - schema: the tool already returns the exact violation and the schema is in context; the model fixes it next step.
 * - wrapper: a generic "<x> failed; inspect ..." envelope without a cause.
 * - runtime: orchestration/approval/job states that do not depend on the arguments the model chose.
 * - host: Viper's own bugs or transient infrastructure, which a model cannot avoid by calling differently.
 * - task: a wrong path/file is specific to that task, not a lesson for later runs.
 */
const NOT_LEARNABLE: Readonly<Record<string, RegExp>> = {
  schema: /invalid_value|do not match the advertised schema|must NOT have additional properties|must have required property|must be [<>]=?\s*\d/i,
  wrapper: /\b(?:failed|published|issues); inspect\b|EXECUTION_FAILED:\s*No successful result is confirmed/i,
  runtime: /Call this tool separately; it was not executed|Prior call settled without further dispatch|Approval expired|"(?:state|status)"\s*:\s*"(?:failed|timed_out)"|Job result attached|\[Tool output compacted/i,
  host: /no such (?:column|table)|SQLITE_|ECONNREFUSED|ETIMEDOUT|ECONNRESET|socket hang up/i,
  task: /PATH_NOT_FOUND|ENOENT/i,
};

/** Returns the reason an error is not worth remembering, or undefined when it may be a reusable pitfall. */
export function unlearnablePitfallReason(errorSnippet: string): string | undefined {
  return Object.keys(NOT_LEARNABLE).find(reason => NOT_LEARNABLE[reason]!.test(errorSnippet));
}

function firstStringField(obj: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const k of keys) {
    if (typeof obj[k] === "string") return obj[k] as string;
  }
  return undefined;
}

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

function extractJsonSummary(parsed: unknown): string | undefined {
  const obj = asRecord(parsed);
  if (!obj) return undefined;
  const src = asRecord(obj.error) ?? obj;
  const msg = firstStringField(src, ["message", "detail", "reason", "summary", "status"])
    ?? (typeof obj.error === "string" ? obj.error : undefined);
  if (msg) {
    const prefix = [src.code, src.field].filter((v): v is string => typeof v === "string").join("/");
    return prefix ? `${prefix}: ${msg}` : msg;
  }
  const keys = Object.keys(obj).slice(0, 4);
  return keys.length ? `keys: ${keys.join(", ")}` : undefined;
}

/** Distills raw or truncated JSON tool output into a concise readable snippet for Auto-pitfall memory. */
export function summarizeToolSnippet(raw: string, limit = 180): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const summary = extractJsonSummary(JSON.parse(trimmed));
      if (summary) return clip(summary, limit);
    } catch {
      const msgMatch = trimmed.match(/"(?:message|error|detail|reason)"\s*:\s*"([^"]{3,200})"/);
      if (msgMatch?.[1]) return clip(msgMatch[1], limit);
    }
  }
  return clip(trimmed, limit);
}

/** Codes whose fix names no concrete action, so they make no rule on their own. */
const GENERIC_CODES: ReadonlySet<string> = new Set(["COMMAND_FAILED", "PYTHON_ERROR", "EXECUTION_FAILED", "INVALID_ARGUMENTS", "SKILL_FAILED"]);
const RULE_LIMIT = 320;

/** "If X, do Y" from what is known about the error, independent of the arguments of one task. */
function knownErrorRule(tool: string, errorSnippet: string): string | undefined {
  const unknown = /Unknown tool: ([\w-]+)/.exec(errorSnippet)?.[1];
  if (unknown) return `If a call fails with "Unknown tool: ${unknown}", load it with viper__search_tools (or call it through viper__call_tool) before calling it again.`;
  const code = /\b([A-Z]+(?:_[A-Z]+)+):/.exec(errorSnippet)?.[1];
  if (!code || GENERIC_CODES.has(code) || !Object.hasOwn(ERROR_CODES, code)) return undefined;
  return `If ${tool} fails with ${code}: ${ERROR_CODES[code as ErrorCode].fix}`;
}

/**
 * Distills a tool error + recovery into an "If X, do Y" rule. The recovery is usually the raw arguments of the call that
 * worked (2026-12-30: notes were cut-off code), so only written advice is quoted; otherwise there is no lesson.
 */
export function distillPitfallRule(tool: string, errorSnippet: string, recoverySnippet: string): string | undefined {
  const cleanErr = summarizeToolSnippet(errorSnippet, 160);
  if (!cleanErr) return undefined;
  if (/RESOURCE_LIMIT/i.test(errorSnippet)) {
    // Only a lesson when the recovery actually narrowed the output; tools without such a parameter learn nothing.
    return /maxChars|limit|format/i.test(recoverySnippet)
      ? `If ${tool} hits RESOURCE_LIMIT: Limit output size (lower maxChars or use a compact format).` : undefined;
  }
  if (/expectedSha256/i.test(errorSnippet)) {
    return `If ${tool} rejects expectedSha256: pass the 64-character hex SHA-256 from the latest read/write.`;
  }
  const known = knownErrorRule(tool, errorSnippet);
  if (known) return clip(known, RULE_LIMIT);
  const advice = recoverySnippet.trim().replace(/\.+$/, "");
  if (!advice || /^[[{]/.test(advice)) return undefined;
  return clip(`If ${tool} fails with "${cleanErr}": ${advice}.`, RULE_LIMIT);
}

/** Auto-records a concise recovered tool pitfall into project memory (idempotent upsert, 7-day TTL). */
export async function recordRecoveredPitfall(
  memory: Pick<ProjectMemoryStore, "save"> & Partial<Pick<ProjectMemoryStore, "search">>,
  scope: TrustedScope,
  tool: string,
  errorSnippet: string,
  recoverySnippet: string,
): Promise<boolean> {
  if (!isAutoPitfallMemoryEnabled()) return false;
  if (unlearnablePitfallReason(errorSnippet) || SECRET_TEXT.test(errorSnippet) || SECRET_TEXT.test(recoverySnippet)) return false;
  const normTool = tool.includes("__") ? tool.slice(tool.lastIndexOf("__") + 2) : tool;
  const rule = distillPitfallRule(normTool, errorSnippet, recoverySnippet);
  if (!rule) return false;
  const hash = createHash("sha256").update(rule).digest("hex").slice(0, 6);
  const title = `Auto-pitfall: ${normTool} [${hash}]`;
  const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
  try {
    const existing = await findPitfallRevision(memory, title);
    await memory.save(scope, {
      project: "workspace",
      kind: "pitfall",
      title,
      body: rule,
      tags: ["auto-learned", "compacted", normTool.toLowerCase().slice(0, 36)],
      expiresAt,
      ...(existing !== undefined ? { expectedRevision: existing } : {}),
    });
    return true;
  } catch {
    return false;
  }
}

async function findPitfallRevision(
  memory: Pick<ProjectMemoryStore, "save"> & Partial<Pick<ProjectMemoryStore, "search">>,
  title: string,
): Promise<number | undefined> {
  if (!memory.search) return undefined;
  const matches = await memory.search(title, { project: "workspace", kind: "pitfall", limit: 20 });
  const needle = title.trim().toLowerCase();
  const hit = matches.items.find(item => item.title.trim().toLowerCase() === needle);
  return hit?.revision;
}
