import type { TrustedScope } from "viper-engine";
import { pitfallCandidates, reliability, skillCandidates, type LedgerRow } from "../learning/candidates.js";
import { behaviorHintLine, type BehaviorReport } from "../learning/behavior.js";
import type { ProjectMemoryStore } from "../memory/store.js";
import type { ProcedureBank } from "../procedures/bank.js";
import { searchRelevantSkills } from "../skills/search.js";
import type { SkillSummary } from "../skills/types.js";
import type { ProgressStore } from "../workspace/progress.js";
import { isAutoPitfallMemoryEnabled } from "./optimization-settings.js";

export interface ProactiveSources {
  readonly progress?: Pick<ProgressStore, "recent">;
  readonly memory?: Pick<ProjectMemoryStore, "search" | "save">;
  readonly procedures?: Pick<ProcedureBank, "search">;
  readonly listSkills?: () => Promise<readonly SkillSummary[]>;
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
  const recent = history.filter(msg => msg.role === "user").slice(-2)
    .map(msg => msg.content.flatMap(b => b.type === "text" && b.text ? [b.text] : []).join(" ").trim())
    .filter(Boolean);
  const latest = recent.at(-1) ?? "";
  if (latest.length < 4 || GREETING.test(latest)) return "";
  return recent.join(" ").slice(0, 240);
}

async function taskLines(progress: NonNullable<ProactiveSources["progress"]>): Promise<string[]> {
  const rows = await progress.recent(8) as readonly (Record<string, unknown> & { body: Record<string, unknown> })[];
  return rows
    .filter(row => row.body?.status === "blocked" || row.body?.status === "working" || row.body?.status === "in_progress")
    .slice(0, 3)
    .map(row => `- [task:${String(row.body.status)}] ${String(row.project_id)}/${String(row.task_id)}: ${clip(String(row.body.goal ?? ""), 100)}`);
}

async function memoryLines(memory: NonNullable<ProactiveSources["memory"]>, query: string): Promise<string[]> {
  const res = await memory.search(query, { limit: 6 });
  const now = Date.now();
  const active = res.items.filter(item => !item.expiresAt || Date.parse(item.expiresAt) > now);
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

async function skillLines(listSkills: NonNullable<ProactiveSources["listSkills"]>, query: string): Promise<string[]> {
  const skills = await listSkills();
  return searchRelevantSkills(skills, query, 2)
    .map(skill => `- [skill] ${skill.name}: ${clip(skill.description, 100)} (pakai skill_read("${skill.name}") bila relevan)`);
}

async function ledgerLines(readLedger: NonNullable<ProactiveSources["readLedger"]>): Promise<string[]> {
  const rows = await readLedger(14);
  const lines: string[] = [];
  for (const item of reliability(rows, 4, 4).filter(entry => entry.failureRate >= 0.4).slice(0, 2)) {
    lines.push(`- [ledger] Tool ${item.tool} sering gagal (${Math.round(item.failureRate * 100)}% dari ${item.calls}x).`);
  }
  for (const p of pitfallCandidates(rows, 2)) {
    lines.push(`- [ledger] Tool ${p.tool} sempat gagal lalu pulih di ${p.recoveredRuns} run terakhir; periksa argumennya sebelum memanggil.`);
  }
  const top = skillCandidates(rows, 1)[0];
  const result = lines.slice(0, 2);
  // Skill repair signal: skill_execute failing repeatedly in the last 7 days suggests a skill_patch review.
  const skillFails = reliability(rows.filter(row => row.at >= Date.now() - 7 * 24 * 3600 * 1000), 4, 3).find(entry => entry.tool === "skill_execute" && entry.failed >= 2);
  if (skillFails) result.push(`- [ledger] skill_execute gagal ${skillFails.failed}x dalam 7 hari terakhir; periksa skill yang dipakai dan pertimbangkan skill_patch dengan pitfall barunya.`);
  // Passive trigger: a workflow that succeeded in several runs may deserve a skill; the agent offers it, the user approves.
  if (top) result.push(`- [ledger] Pola ${top.steps.slice(0, 4).join(" > ")} berhasil di ${top.runs} run; bila tugas ini berulang, tawarkan skill_propose (tool_learning_candidates).`);
  return result;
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
    sources.listSkills ? settled(skillLines(sources.listSkills, query)) : Promise.resolve([]),
    sources.readLedger ? settled(ledgerLines(sources.readLedger)) : Promise.resolve([]),
    sources.readBehavior ? settled(behaviorLines(sources.readBehavior, history, query)) : Promise.resolve([]),
  ]);
  const lines = [...tasks, ...memories, ...procs, ...skills, ...ledger, ...behavior, ...codeMapLines(sources.readCodeMap, query)];
  if (!lines.length) return undefined;
  const header = "KONTEKS PROAKTIF (catatan workspace — verifikasi ulang sebelum bertindak):";
  const body = `${header}\n${lines.join("\n")}`;
  return body.length > MAX_CONTEXT_CHARS ? `${body.slice(0, MAX_CONTEXT_CHARS - 1)}…` : body;
}

const SECRET_TEXT = /(api[_-]?key|secret|password|passwd|token)\s*[:=]\s*\S{8,}|-----BEGIN [A-Z ]*PRIVATE KEY|\b(sk|ghp|xox[bp]|vps)_[A-Za-z0-9]{16,}/i;
const TRANSIENT_NOISE = /Call this tool separately; it was not executed|Command failed; inspect the structured result|EXECUTION_FAILED:\s*No successful result is confirmed|"(?:state|status)"\s*:\s*"failed"/i;

function firstStringField(obj: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const k of keys) {
    if (typeof obj[k] === "string") return obj[k] as string;
  }
  return undefined;
}

const asString = (value: unknown) => (typeof value === "string" ? value : undefined);
const asRecord = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined);

/** The first human-readable text among the usual error/status fields. */
function messageOf(src: Record<string, unknown>, obj: Record<string, unknown>): string | undefined {
  return asString(src.message) ?? asString(obj.error) ?? asString(src.detail) ?? asString(src.reason) ?? asString(src.summary) ?? asString(src.status);
}

function extractJsonSummary(parsed: unknown): string | undefined {
  const obj = asRecord(parsed);
  if (!obj) return undefined;
  const src = asRecord(obj.error) ?? obj;
  const msg = messageOf(src, obj);
  if (msg) {
    const prefix = [asString(src.code), asString(src.field)].filter(Boolean).join("/");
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

/** Distills a tool error + recovery into a concise causal rule (GEPA-style reflective compression). */
export function distillPitfallRule(tool: string, errorSnippet: string, recoverySnippet: string): string | undefined {
  const cleanErr = summarizeToolSnippet(errorSnippet, 160);
  if (!cleanErr) return undefined;
  if (/must NOT have additional properties/i.test(errorSnippet)) {
    return `${tool}: Jangan kirim properti di luar skema resmi tool.`;
  }
  if (/RESOURCE_LIMIT/i.test(errorSnippet)) {
    return `${tool}: Batasi ukuran output (perkecil maxChars atau gunakan format ringkas).`;
  }
  if (/PATH_NOT_FOUND/i.test(errorSnippet)) {
    return `${tool}: Verifikasi path dengan os_directory_list sebelum membaca atau menulis.`;
  }
  if (/expectedSha256/i.test(errorSnippet)) {
    return `${tool}: expectedSha256 wajib berupa hash SHA-256 hex 64 karakter dari pembacaan/penulisan terakhir.`;
  }
  const cleanOk = summarizeToolSnippet(recoverySnippet, 120);
  const recoveryHint = cleanOk && !cleanOk.startsWith("keys:") ? `; gunakan pola: ${cleanOk}` : "";
  return clip(`${tool}: Hindari error "${cleanErr}"${recoveryHint}.`, 220);
}

/** Auto-records a concise recovered tool pitfall into project memory (idempotent upsert, 7-day TTL). */
export async function recordRecoveredPitfall(
  memory: Pick<ProjectMemoryStore, "save">,
  scope: TrustedScope,
  tool: string,
  errorSnippet: string,
  recoverySnippet: string,
): Promise<boolean> {
  if (!isAutoPitfallMemoryEnabled()) return false;
  if (TRANSIENT_NOISE.test(errorSnippet) || SECRET_TEXT.test(errorSnippet) || SECRET_TEXT.test(recoverySnippet)) return false;
  const rule = distillPitfallRule(tool, errorSnippet, recoverySnippet);
  if (!rule) return false;
  const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
  try {
    await memory.save(scope, {
      project: "workspace",
      kind: "pitfall",
      title: `Auto-pitfall: ${tool}`,
      body: rule,
      tags: ["auto-learned", "compacted", tool.toLowerCase().slice(0, 36)],
      expiresAt,
    });
    return true;
  } catch {
    return false;
  }
}
