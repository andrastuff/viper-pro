import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { detectOs } from "../tools/os/detector.js";
import { workspacePath } from "../tools/os/workspace.js";
import { assertExecutionPolicy } from "../sandbox/policy.js";
import type { PythonWorkspace } from "../python/workspace.js";
import type { JobSpec, JobStartInput } from "./types.js";
export async function shellSpec(input: JobStartInput, requireDocker = false): Promise<JobSpec> {
  assertExecutionPolicy("os_shell_exec", requireDocker);
  const command = input.command?.trim();
  if (!command || input.file || input.project) throw new Error("Invalid job parameters: shell requires command without file/project");
  const os = await detectOs();
  if (os.platform !== "win32") return { binary: os.defaultShell, args: ["-c", command], summary: command.slice(0, 300), env: {} };
  const code = `[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $ErrorActionPreference='Stop';
    try { & { ${command} }; if ($LASTEXITCODE -ne $null) {exit $LASTEXITCODE}; exit 0 } catch {[Console]::Error.WriteLine($_.Exception.Message); exit 1}`;
  return { binary: os.defaultShell, args: ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(code, "utf16le").toString("base64")], summary: command.slice(0, 300), env: {} };
}
export async function pythonSpec(input: JobStartInput, python: PythonWorkspace | undefined, directory: string, cwd: string, requireDocker = false): Promise<JobSpec> {
  const managed = enabledPython(python, requireDocker), valid = pythonInput(input);
  const environment = await managed.environments.require(valid.project, valid.revision), runtime = managed.runtime;
  const { file, snapshot } = await snapshotScript(valid.file, valid.expectedSha256, runtime.paths.workspace, directory);
  const source = await runtime.paths.runtimePath(file), pinned = await runtime.paths.runtimePath(snapshot);
  const working = await runtime.paths.runtimePath(cwd), args = input.args ?? [];
  const bootstrap = "import sys,os,pathlib; source,pinned,working=sys.argv[1:4];sys.argv=[source]+sys.argv[4:];os.chdir(working);sys.path.insert(0,os.path.dirname(source));exec(compile(pathlib.Path(pinned).read_text(encoding='utf-8-sig'),source,'exec'),{'__name__':'__main__','__file__':source})";
  const command = await runtime.command(await runtime.paths.python(environment.project, environment.generation), ["-I", "-X", "utf8", "-u", "-c", bootstrap, source, pinned, working, ...args]);
  return { binary: command.binary, args: command.args, summary: ["python", input.file, ...args].join(" ").slice(0, 300),
    env: { VIPER_PRO_WORKSPACE_ROOT: runtime.config.backend === "docker" ? "/workspace" : runtime.paths.workspace,
      VIPER_PROJECT_ROOT: await runtime.paths.runtimePath(await runtime.paths.taskDirectory(environment.project)) },
    ...(command.container ? { containerId: command.container } : {}), cleanup: () => runtime.cleanup(command), project: environment.project, file: valid.file };
}
function enabledPython(python: PythonWorkspace | undefined, requireDocker: boolean) {
  if (!python?.runtime.config.enabled) throw new Error("Managed Python is disabled by operator policy");
  if (requireDocker && python.runtime.config.backend !== "docker") throw new Error("Docker sandbox requested: native Python job is disabled"); return python;
}
function pythonInput(input: JobStartInput) {
  if (input.command) throw new Error("Invalid Python job: command is not supported");
  const { project, revision, file, expectedSha256 } = input;
  if (!project || !revision || !file || !expectedSha256) throw new Error("Invalid job parameters: python requires project/revision/file/hash");
  return { project, revision, file, expectedSha256 };
}
async function snapshotScript(value: string, hash: string, workspace: string, directory: string) {
  const file = await workspacePath(workspace, value), stat = await fs.stat(file);
  if (!stat.isFile() || stat.size > 262144 || path.extname(file) !== ".py") throw new Error("Invalid workspace Python script");
  const bytes = await fs.readFile(file);
  if (createHash("sha256").update(bytes).digest("hex") !== hash) throw new Error("File changed; read it and approve the current script hash");
  const snapshot = path.join(directory, "script.py"); await fs.writeFile(snapshot, bytes, { flag: "wx", mode: 0o600 }); return { file, snapshot };
}
