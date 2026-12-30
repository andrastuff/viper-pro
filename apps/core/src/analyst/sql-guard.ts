import { DetailedToolError } from "../tools/os/tool-error.js";

/**
 * Second line of defence and clear messages for the model. The real boundary is the database account (SELECT on approved
 * views only) plus the READ ONLY transaction every query runs in.
 */
const MAX_SQL = 20_000;
const QUOTED_OR_COMMENT = /'(?:[^'\\]|\\[\s\S]|'')*'|"(?:[^"\\]|\\[\s\S]|"")*"|`(?:[^`]|``)*`|\/\*[\s\S]*?\*\/|--(?=\s|$)[^\n]*|#[^\n]*/g;
const FORBIDDEN = /\b(into|outfile|dumpfile|load_file|sleep|benchmark|get_lock|release_lock|release_all_locks|master_pos_wait|source_pos_wait|wait_for_executed_gtid_set)\b|\bfor\s+(update|share)\b|\block\s+in\s+share\s+mode\b|:=|@@/i;
const SECRET_COLUMN = /(^|_)(password|passwd|pwd|passcode|pin|otp|secret|token|api_?key|private_?key|remember_token|recovery_codes?|cvv)(_|$)/i;

function refuse(detail: string): never { throw new DetailedToolError("Query refused", detail); }

export function readOnlySql(input: string): string {
  const sql = input.trim().replace(/;\s*$/, "").trim();
  if (!sql) refuse("SQL is empty.");
  if (sql.length > MAX_SQL) refuse(`SQL is longer than ${MAX_SQL} characters.`);
  if (/\/\*[!+]/.test(sql)) refuse("Executable or hint comments (/*! or /*+) are not allowed.");
  const bare = sql.replace(QUOTED_OR_COMMENT, " ").trim();
  if (/['"`]|\/\*/.test(bare)) refuse("Unbalanced quote or comment.");
  if (bare.includes(";")) refuse("Only one statement per call.");
  if (!/^\(*\s*(select|with)\b/i.test(bare)) refuse("Only SELECT (or WITH ... SELECT) is allowed. Use analyst_schema for tables and columns.");
  const hit = FORBIDDEN.exec(bare);
  if (hit) refuse(`Not allowed in analyst queries: ${hit[0]}`);
  return sql;
}

/** Checked against the original column name, so renaming a secret column with AS does not reveal it. */
export function isSecretColumn(name: string | undefined): boolean {
  return name !== undefined && SECRET_COLUMN.test(name.replace(/([a-z0-9])([A-Z])/g, "$1_$2"));
}
