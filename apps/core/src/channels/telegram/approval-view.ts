/**
 * Human-readable approval cards for Telegram: a plain-language action, the arguments that matter,
 * secrets masked, and the raw tool name as a small reference line. Pure presentation (no model calls).
 */
const SECRET_KEY = /pass(word)?|secret|token|api[_-]?key|authorization|cookie|credential|private[_-]?key/i;
const VALUE_MAX = 300;
const BODY_MAX = 1500;

type Args = Record<string, unknown>;
type View = { readonly label: string; readonly lines: readonly string[] };
type Describe = (args: Args) => readonly string[];

/** "os__os_shell_exec" / "os_shell_exec" / "shell_exec" → "shell_exec". */
export function toolKey(name: string): string {
  const base = name.includes("__") ? name.slice(name.lastIndexOf("__") + 2) : name;
  return base.replace(/^os_/, "");
}

function clip(text: string, max = VALUE_MAX): string {
  const flat = text.length > max ? `${text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/u, "")}…` : text;
  return flat;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

/** Indents a (possibly multi-line) value so it reads as a quoted block under its label. */
function block(text: string, maxLines = 8): string[] {
  const rows = clip(text, 600).split("\n");
  const shown = rows.slice(0, maxLines).map(row => `   ${row}`);
  if (rows.length > maxLines) shown.push(`   … (+${rows.length - maxLines} baris)`);
  return shown;
}

function lineCount(value: unknown): number | undefined {
  return typeof value === "string" ? value.split("\n").length : undefined;
}

function inline(value: unknown, depth = 0): string {
  if (value === null || value === undefined) return "-";
  if (typeof value === "string") return clip(value.replace(/\s*\n\s*/g, " ⏎ "));
  if (typeof value !== "object") return String(value);
  if (depth > 1) return "…";
  if (Array.isArray(value)) return clip(`[${value.slice(0, 10).map(item => inline(item, depth + 1)).join(", ")}${value.length > 10 ? ", …" : ""}]`);
  const entries = Object.entries(value as Args).slice(0, 10)
    .map(([key, item]) => `${key}: ${SECRET_KEY.test(key) ? "***" : inline(item, depth + 1)}`);
  return clip(`{ ${entries.join(", ")} }`);
}

/** Generic fallback: one `name: value` line per argument, secrets masked. */
function generic(args: Args, skip: readonly string[] = []): string[] {
  return Object.entries(args).filter(([key, value]) => !skip.includes(key) && value !== undefined)
    .slice(0, 12).map(([key, value]) => `• ${key}: ${SECRET_KEY.test(key) ? "***" : inline(value)}`);
}

const shell: Describe = args => {
  const command = str(args.command);
  const rest = generic(args, ["command", "cwd"]);
  return [...(command ? block(command) : []), ...(str(args.cwd) ? [`📁 di ${clip(String(args.cwd), 200)}`] : []), ...rest];
};

const fileWrite: Describe = args => {
  const lines = lineCount(args.content);
  return [`📄 ${clip(String(args.path ?? "-"), 200)}`, ...(lines !== undefined ? [`isi: ${lines} baris`] : []),
    ...(args.overwrite === true ? ["⚠️ menimpa file yang ada"] : [])];
};

const fileEdit: Describe = args => {
  const out = [`📄 ${clip(String(args.path ?? "-"), 200)}`];
  if (Array.isArray(args.edits)) out.push(`${args.edits.length} perubahan teks`);
  else if (typeof args.startLine === "number") out.push(`baris ${args.startLine}–${typeof args.endLine === "number" ? args.endLine : args.startLine}`);
  else if (str(args.target)) out.push("ganti:", ...block(String(args.target), 2));
  return out;
};

const python: Describe = args => {
  const code = str(args.code);
  return [...(str(args.file) ? [`📄 ${clip(String(args.file), 200)}`] : []), ...(code ? block(code, 6) : []),
    ...(str(args.project) ? [`project: ${args.project}`] : [])];
};

const DESCRIBE: Record<string, { label: string; describe: Describe }> = {
  shell_exec: { label: "💻 Jalankan perintah", describe: shell },
  sandbox_exec: { label: "💻 Jalankan perintah (sandbox)", describe: shell },
  file_write: { label: "📝 Tulis file", describe: fileWrite },
  file_edit: { label: "✏️ Ubah file", describe: fileEdit },
  python_execute: { label: "🐍 Jalankan Python", describe: python },
  job_start: { label: "⚙️ Mulai job latar", describe: args => [...(str(args.command) ? block(String(args.command)) : []), ...generic(args, ["command"])] },
  self_restart: { label: "⚠️ Restart layanan Viper", describe: args => generic(args) },
  email_send: { label: "⚠️ Kirim email", describe: args => generic(args) },
  skill_execute: { label: "🧩 Jalankan skill", describe: args => generic(args, ["revision"]) },
  artifact_publish: { label: "📎 Bagikan file", describe: args => generic(args) },
  computer_use: { label: "🖱️ Kendalikan desktop", describe: args => generic(args) },
};

export function approvalView(toolName: string, rawArgs: unknown): View {
  const args: Args = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs as Args : { value: rawArgs };
  const key = toolKey(toolName);
  const known = DESCRIBE[key];
  const label = known?.label ?? `🔧 ${key.replace(/_/g, " ")}`;
  const lines = (known ? known.describe(args) : generic(args));
  let body = lines.join("\n");
  if (body.length > BODY_MAX) body = `${clip(body, BODY_MAX)}`;
  return { label, lines: [label, ...(body ? [body] : []), `(${clip(toolName, 80)})`] };
}
