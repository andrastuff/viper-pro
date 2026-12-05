/**
 * Shell results carried redundant envelope fields into every later model call. Measured on engine.db (2026-12-05,
 * 1,773 os_shell_exec/sandbox_exec results, weighted by how long each stayed in context): the echoed command was 18.1%
 * of the load (it is already in the tool call's arguments) and default-valued meta fields 9.8% (1,409 empty stderr).
 * Only values that carry no information are dropped: a command that differs from the argument (rewritten), a true flag,
 * non-empty stderr, and every other field stay. Readers treat a missing flag as false (apps/ui terminal.ts parseResultData).
 */
const SHELL_TOOLS = new Set(["os_shell_exec", "sandbox_exec"]);
const FALSE_FLAGS = ["cancelled", "timedOut", "truncated"] as const; // sandboxed:false stays: it warns of native fallback

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Keys whose value says nothing: the echoed command, false flags, empty stderr and (shell tool only) the shell name. */
function redundantKeys(toolName: string, args: Readonly<Record<string, unknown>>, result: Record<string, unknown>): string[] {
  const keys: string[] = FALSE_FLAGS.filter(flag => result[flag] === false);
  if (typeof result.command === "string" && result.command === args.command) keys.push("command");
  if (result.stderr === "") keys.push("stderr");
  // The active shell is stated in every run context; os_info reports it on demand.
  if (toolName === "os_shell_exec" && typeof result.shell === "string") keys.push("shell");
  return keys;
}

export function compactShellEnvelope(toolName: string, args: Readonly<Record<string, unknown>>, value: unknown): unknown {
  if (!SHELL_TOOLS.has(toolName) || !isRecord(value)) return value;
  const drop = new Set(redundantKeys(toolName, args, value));
  return Object.fromEntries(Object.entries(value).filter(([key]) => !drop.has(key)));
}
