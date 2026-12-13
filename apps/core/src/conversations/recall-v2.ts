import type { ProQuery } from "../runtime/database.js";
import { renderArchiveBlocks, sanitizeArchiveText } from "./archive.js";
import { extractText } from "./text.js";

const SENSITIVE_ARG = /(?:api[_-]?key|password|passwd|pwd|secret|credential|private[_-]?key|token|authorization|cookie)/i;
const LOCATOR_KEYS = [
  "path", "paths", "file", "filePattern", "pattern", "query", "url", "command",
  "project", "skill", "name", "conversationId", "messageId", "id", "startLine", "endLine", "offset",
] as const;
const MAX_VALUE_CHARS = 80;
const MAX_LOCATOR_CHARS = 140;
const MAX_INTRA_IDS = 10_000;
export const ACTIVE_RUN_SQL = "('queued','running','waiting_for_input','waiting_for_approval','waiting_for_agents')";

export interface ParsedToolCall {
  readonly id: string;
  readonly name: string;
  readonly locator: string;
}

export type ActiveConversationScope =
  | { readonly mode: "inactive" }
  | { readonly mode: "uncompacted_active" }
  | { readonly mode: "active_cutoff"; readonly cutPosition: number; readonly intraTurnIds: readonly string[] };

/** Candidate flag for Phase 2 recall enhancements (default OFF for paired ablation, PLAN-KOMPAKSI §8.3). */
export function recallV2Enabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return /^(?:1|true|on|yes)$/i.test(env.VIPER_RECALL_V2?.trim() ?? "");
}

export function baseToolName(raw: string): string {
  const sep = raw.indexOf("__");
  return sep >= 0 ? raw.slice(sep + 2) : raw;
}

function clipShort(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function scalarText(value: unknown): string | undefined {
  if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") return undefined;
  const clean = sanitizeArchiveText(String(value)).replace(/\s+/g, " ").trim();
  return clean ? clipShort(clean, MAX_VALUE_CHARS) : undefined;
}

function formatArrayArg(values: readonly unknown[]): string | undefined {
  const items = values.slice(0, 2).map(scalarText).filter((item): item is string => Boolean(item));
  if (!items.length) return undefined;
  const extra = values.length > 2 ? `(+${values.length - 2})` : "";
  return clipShort(`${items.join(",")}${extra}`, MAX_VALUE_CHARS);
}

function formatArgValue(key: string, value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (SENSITIVE_ARG.test(key)) return "[REDACTED]";
  if (Array.isArray(value)) return formatArrayArg(value);
  return scalarText(value);
}

function pickLocatorKeys(args: Record<string, unknown>): readonly string[] {
  const known = LOCATOR_KEYS.filter(key => Object.hasOwn(args, key));
  return known.length > 0 ? known : Object.keys(args).slice(0, 2);
}

export function formatToolLocator(rawArgs: unknown): string {
  if (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) return "";
  const args = rawArgs as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of pickLocatorKeys(args)) {
    const formatted = formatArgValue(key, args[key]);
    if (!formatted) continue;
    parts.push(`${key}=${formatted}`);
    if (parts.length >= 3) break;
  }
  return clipShort(parts.join(" "), MAX_LOCATOR_CHARS);
}

function parseJsonValue(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  try { return JSON.parse(raw) as unknown; } catch { return undefined; }
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function toParsedCall(item: unknown): ParsedToolCall | undefined {
  const rec = asObject(item);
  if (!rec) return undefined;
  const fn = asObject(rec.function);
  const rawName = nonEmptyString(rec.name) ?? nonEmptyString(fn?.name) ?? "tool";
  const rawArgs = rec.arguments !== undefined ? rec.arguments : fn?.arguments;
  const id = typeof rec.id === "string" ? rec.id : "";
  return { id, name: baseToolName(rawName), locator: formatToolLocator(parseJsonValue(rawArgs)) };
}

export function parseAssistantToolCalls(rawCalls: unknown): readonly ParsedToolCall[] {
  const parsed = parseJsonValue(rawCalls);
  if (!Array.isArray(parsed)) return [];
  return parsed.map(toParsedCall).filter((call): call is ParsedToolCall => Boolean(call));
}

export function formatAssistantCallsSummary(calls: readonly ParsedToolCall[]): string {
  if (!calls.length) return "";
  const items = calls.map(call => (call.locator ? `${call.name} ${call.locator}` : call.name));
  return `[tool_calls: ${items.join("; ")}]`;
}

export function formatToolIndexEntry(toolName: string | undefined, outcome: string | undefined, call?: ParsedToolCall): string {
  const fallback = call ? call.name : "tool";
  const name = baseToolName(toolName || fallback);
  const status = outcome || "unknown";
  return call?.locator ? `[${name} ${call.locator}: ${status}]` : `[${name}: ${status}]`;
}

export function extractSearchableContent(
  role: string | undefined,
  content: unknown,
  toolCalls: unknown,
  includeTools: boolean,
): string {
  if (role === "tool") {
    const blocks = parseJsonValue(content);
    return Array.isArray(blocks) ? renderArchiveBlocks(blocks, false).trim() : "";
  }
  const prose = sanitizeArchiveText(extractText(content));
  if (role !== "assistant" || !includeTools) return prose;
  const summary = formatAssistantCallsSummary(parseAssistantToolCalls(toolCalls));
  return [prose, summary].filter(Boolean).join("\n");
}

function parseIntraTurnIds(cp: Record<string, unknown> | undefined): readonly string[] {
  const raw = cp?.intraTurn;
  if (!Array.isArray(raw)) return [];
  const ids = new Set<string>();
  for (const entry of raw) {
    if (Array.isArray(entry) && typeof entry[0] === "string" && entry[0]) ids.add(entry[0]);
    if (ids.size >= MAX_INTRA_IDS) break;
  }
  return [...ids];
}

function parseCheckpointRecord(rawState: unknown): {
  readonly firstId: unknown;
  readonly covered: number;
  readonly intraTurnIds: readonly string[];
} | undefined {
  const parsed = parseJsonValue(rawState);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  const state = parsed as Record<string, unknown>;
  const rawCp = state.contextCheckpoint;
  const cp = rawCp && typeof rawCp === "object" ? (rawCp as Record<string, unknown>) : undefined;
  const covered = Math.max(0, Math.trunc(Number(cp?.coveredMessages || 0)));
  return { firstId: state.historyWindowFirst, covered, intraTurnIds: parseIntraTurnIds(cp) };
}

function historyBubbleLimit(env: Readonly<Record<string, string | undefined>> = process.env): number {
  const parsed = Number.parseInt(env.VIPER_MAX_CHAT_BUBBLES || env.VIPER_MAX_HISTORY_MESSAGES || "0", 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0;
}

async function resolveBubbleWindowStart(
  db: ProQuery,
  owner: readonly string[],
  conversationId: string,
  runId: string,
): Promise<number> {
  const limit = historyBubbleLimit();
  if (limit <= 0) return 1;
  const res = await db.query(
    `SELECT position FROM viper_engine.messages
     WHERE actor_id = $1 AND app_id = $2 AND tenant_key = $3 AND conversation_id = $4
       AND role = 'user' AND position <= coalesce(
         (SELECT min(position) FROM viper_engine.messages
          WHERE actor_id = $1 AND app_id = $2 AND tenant_key = $3 AND conversation_id = $4 AND run_id = $5),
         (SELECT max(position) FROM viper_engine.messages
          WHERE actor_id = $1 AND app_id = $2 AND tenant_key = $3 AND conversation_id = $4),
         0
       )
     ORDER BY position DESC LIMIT 1 OFFSET $6`,
    [...owner, conversationId, runId, limit - 1],
  );
  const row = res.rows[0] as Record<string, unknown> | undefined;
  return row ? Math.max(1, Number(row.position || 1)) : 1;
}

async function resolveWindowStart(
  db: ProQuery,
  owner: readonly string[],
  conversationId: string,
  runId: string,
  firstId: unknown,
): Promise<number> {
  if (firstId === null) return 1;
  if (firstId === undefined) return resolveBubbleWindowStart(db, owner, conversationId, runId);
  if (typeof firstId !== "string" || !firstId) return 1;
  const res = await db.query(
    `SELECT position FROM viper_engine.messages
     WHERE actor_id = $1 AND app_id = $2 AND tenant_key = $3 AND conversation_id = $4 AND id = $5`,
    [...owner, conversationId, firstId],
  );
  const row = res.rows[0] as Record<string, unknown> | undefined;
  return row ? Math.max(1, Number(row.position || 1)) : 1;
}

async function resolveInterTurnCut(
  db: ProQuery,
  owner: readonly string[],
  conversationId: string,
  windowPos: number,
  covered: number,
): Promise<number> {
  if (covered <= 0) return windowPos;
  const atCut = await db.query(
    `SELECT position FROM viper_engine.messages
     WHERE actor_id = $1 AND app_id = $2 AND tenant_key = $3 AND conversation_id = $4 AND position >= $5
     ORDER BY position ASC LIMIT 1 OFFSET $6`,
    [...owner, conversationId, windowPos, covered],
  );
  const row = atCut.rows[0] as Record<string, unknown> | undefined;
  if (row) return Number(row.position || windowPos);
  const maxRes = await db.query(
    `SELECT coalesce(max(position), 0) + 1 AS cut FROM viper_engine.messages
     WHERE actor_id = $1 AND app_id = $2 AND tenant_key = $3 AND conversation_id = $4`,
    [...owner, conversationId],
  );
  const maxRow = maxRes.rows[0] as Record<string, unknown> | undefined;
  return maxRow ? Number(maxRow.cut || windowPos) : windowPos;
}

async function readRunCheckpoint(db: ProQuery, owner: readonly string[], runId: string): Promise<unknown> {
  const cpRes = await db.query(
    `SELECT rc.state FROM viper_engine.runtime_checkpoints rc
     WHERE rc.actor_id = $1 AND rc.app_id = $2 AND rc.tenant_key = $3 AND rc.run_id = $4
     ORDER BY rc.revision DESC LIMIT 1`,
    [...owner, runId],
  );
  const row = cpRes.rows[0] as Record<string, unknown> | undefined;
  return row ? row.state : undefined;
}

export async function resolveConversationSearchScope(
  db: ProQuery,
  sqlite: boolean,
  owner: readonly string[],
  aliveSql: string,
  conversationId: string,
): Promise<ActiveConversationScope> {
  const conv = await db.query(
    `SELECT c.id FROM viper_engine.conversations c
     WHERE c.actor_id = $1 AND c.app_id = $2 AND c.tenant_key = $3 AND c.id = $4 AND ${aliveSql}`,
    [...owner, conversationId],
  );
  if (conv.rows.length === 0) throw new Error("Conversation not found for this user (it may be deleted)");
  const runOrder = sqlite ? "r.created_at_ms" : "r.created_at";
  const active = await db.query(
    `SELECT r.id FROM viper_engine.runs r
     WHERE r.actor_id = $1 AND r.app_id = $2 AND r.tenant_key = $3 AND r.conversation_id = $4 AND r.status IN ${ACTIVE_RUN_SQL}
     ORDER BY CASE WHEN r.parent_run_id IS NULL THEN 0 ELSE 1 END ASC, ${runOrder} DESC, r.id DESC LIMIT 1`,
    [...owner, conversationId],
  );
  if (active.rows.length === 0) return { mode: "inactive" };
  const activeRunId = String((active.rows[0] as Record<string, unknown>).id ?? "");
  const record = parseCheckpointRecord(await readRunCheckpoint(db, owner, activeRunId));
  if (!record) return { mode: "uncompacted_active" };
  const windowPos = await resolveWindowStart(db, owner, conversationId, activeRunId, record.firstId);
  const cutPosition = await resolveInterTurnCut(db, owner, conversationId, windowPos, record.covered);
  if (cutPosition <= 1 && record.intraTurnIds.length === 0) return { mode: "uncompacted_active" };
  return { mode: "active_cutoff", cutPosition, intraTurnIds: record.intraTurnIds };
}
