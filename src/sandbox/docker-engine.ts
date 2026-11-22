import { randomUUID } from "node:crypto";
import { executeProgram } from "../tools/os/shell.js";
import { dockerOptions } from "./docker-options.js";
import type { SandboxExecutionOptions, SandboxExecutionResult } from "./types.js";
import { cleanupContainer, type CommandRunner } from "./docker-cleanup.js";
export class DockerSandboxEngine {
  constructor(private readonly workspaceRoot: string, private readonly run: CommandRunner = executeProgram) {}
  async execute(options: SandboxExecutionOptions): Promise<SandboxExecutionResult> {
    const name = "viper-sandbox-" + randomUUID(); const args = await dockerOptions(this.workspaceRoot, name, options);
    let cleanupConfirmed = false;
    const started = Date.now();
    const result = await this.run("docker", args, { timeoutMs: options.timeoutMs, maxBufferBytes: options.maxBufferBytes,
      signal: options.signal }).finally(async () => { cleanupConfirmed = await cleanupContainer(name, this.run); });
    return { ...result, durationMs: Date.now() - started, engine: "docker", command: options.command,
      exitCode: cleanupConfirmed ? result.exitCode : 125, cancelled: result.cancelled ?? false,
      sandboxed: true, containerId: name, cleanupConfirmed,
      ...(!cleanupConfirmed ? { warning: "Container cleanup is unconfirmed. Inspect this task-owned container before retrying." } : {}) };
  }
}
