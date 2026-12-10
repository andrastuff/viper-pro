import fs from "node:fs/promises";
import path from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { executeProgram } from "../tools/os/shell.js";
import { DetailedToolError } from "../tools/os/tool-error.js";
import { workspacePath } from "../tools/os/workspace.js";
import type { SkillDefinition, SkillExecutionOptions } from "./types.js";
import { localVenvPython } from "../config/app-root.js";

export interface SkillRunnerConfig { readonly workspaceRoot?: string; readonly python?: string; readonly envAllowlist?: readonly string[] }
export class SkillRunner {
  constructor(private readonly config: SkillRunnerConfig = {}) {}
  async execute(skill: SkillDefinition, options: SkillExecutionOptions) {
    const script = selectedScript(skill, options.script);
    const params = skillParameters(skill, script.runtime, options);
    const scriptFile = await workspacePath(skill.skillDir, script.absolutePath);
    const workspace = this.config.workspaceRoot ?? process.cwd();
    const cwd = await workspacePath(workspace, options.cwd ?? ".");
    const command = await runtime(script.runtime, scriptFile, this.config.python);
    const env = environment(this.config, skill, workspace, params, options.env);
    const result = await executeProgram(command.binary, [...command.args, ...(options.args ?? [])], executionOptions(options, cwd, env));
    return { ...result, cancelled: result.cancelled ?? false, skill: skill.metadata.name, script: script.name, runtime: script.runtime,
      ...parsed(result.stdout, result.truncated) };
  }
}
function selectedScript(skill: SkillDefinition, name?: string) {
  const exact = skill.scripts.find(candidate => candidate.relativePath === name);
  const matches = skill.scripts.filter(candidate => candidate.name === name);
  if (name && !exact && matches.length > 1) throw new Error("Ambiguous script name; use the relative script path");
  const script = name ? exact ?? matches[0] : skill.entryScript;
  if (!script) throw new Error("Skill script is unavailable"); return script;
}
function environment(config: SkillRunnerConfig, skill: SkillDefinition, workspace: string, params: Record<string, unknown>, extra: Record<string, string> = {}) {
  const inherited = Object.fromEntries((config.envAllowlist ?? []).flatMap(key => process.env[key] === undefined ? [] : [[key, process.env[key]!]]));
  return { ...inherited, VIPER_SKILL_PARAMS: JSON.stringify(params), VIPER_SKILL_NAME: skill.metadata.name,
    VIPER_SKILL_DIR: skill.skillDir, VIPER_PRO_WORKSPACE_ROOT: workspace, MPLCONFIGDIR: path.join(workspace, ".viper-cache", "matplotlib"),
    OMP_NUM_THREADS: "1", OPENBLAS_NUM_THREADS: "1", MKL_NUM_THREADS: "1", NUMEXPR_NUM_THREADS: "1", ...extra };
}
function executionOptions(options: SkillExecutionOptions, cwd: string, env: Record<string, string>) {
  return { cwd, env, timeoutMs: options.timeoutMs ?? 60000, maxBufferBytes: 65536, ...(options.signal ? { signal: options.signal } : {}) };
}
function skillParameters(skill: SkillDefinition, runtime: string, options: SkillExecutionOptions) {
  if (options.revision && options.revision !== skill.revision) throw new Error("Skill changed; read it again and approve a fresh revision");
  if (runtime === "sql" && options.args?.length) {
    throw new DetailedToolError("Invalid skill arguments", "SQL skills do not accept CLI args. Omit args to run the reviewed SQL script.");
  }
  const params = options.params ?? {};
  if (Buffer.byteLength(JSON.stringify(params)) > 65536) throw new Error("Skill parameters exceed limit");
  const validate = new Ajv2020({ strict: false, validateFormats: false }).compile(skill.metadata.parameters ?? { type: "object" });
  if (!validate(params)) throw new Error("Parameters do not match the skill schema; use skill_read");
  return params;
}
async function runtime(kind: string, file: string, python?: string) {
  const commands: Record<string, { binary: string; args: string[] }> = {
    node: { binary: process.execPath, args: [...(file.endsWith(".ts") ? ["--experimental-strip-types"] : []), file] },
    powershell: { binary: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-File", file] },
    bash: { binary: "/bin/bash", args: [file] }, sql: { binary: "psql", args: ["--no-psqlrc", "--set", "ON_ERROR_STOP=1", "-f", file] },
  };
  if (kind !== "python") { const command = commands[kind]; if (!command) throw new Error("Unsupported runtime"); return command; }
  const local = localVenvPython(); // app-root .venv, not cwd (monorepo: core runs from apps/core)
  return { binary: python ?? local ?? (process.platform === "win32" ? "python" : "python3"), args: ["-I", "-X", "utf8", file] };
}
function parsed(text: string, truncated?: boolean): { parsedOutput?: unknown } {
  if (truncated) return {};
  try { return { parsedOutput: JSON.parse(text) as unknown }; } catch { return {}; }
}
