import { executeProgram } from "../tools/os/shell.js";
import type { CommandRunner } from "./docker-cleanup.js";
import type { SandboxExecutionOptions, SandboxExecutionResult, SshSandboxConfig } from "./types.js";

const SAFE_HOST = /^[a-zA-Z0-9._-]+$/;
const SAFE_USER = /^[a-zA-Z0-9._-]+$/;
const SAFE_PATH = /^[^\0\r\n]+$/;

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/** Builds validated non-interactive SSH CLI arguments for remote sandboxed execution. */
export function buildSshArgs(config: SshSandboxConfig, command: string): readonly string[] {
  if (!SAFE_HOST.test(config.host)) throw new Error("Invalid SSH sandbox host");
  if (config.user && !SAFE_USER.test(config.user)) throw new Error("Invalid SSH sandbox user");
  if (config.port !== undefined && (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535)) {
    throw new Error("Invalid SSH sandbox port");
  }
  if (config.identityFile && !SAFE_PATH.test(config.identityFile)) throw new Error("Invalid SSH identityFile");
  if (config.remoteWorkdir && !SAFE_PATH.test(config.remoteWorkdir)) throw new Error("Invalid SSH remoteWorkdir");

  const args: string[] = [
    "-o", "BatchMode=yes",
    "-o", "ConnectTimeout=10",
    "-o", "StrictHostKeyChecking=accept-new",
  ];
  if (config.port !== undefined) args.push("-p", String(config.port));
  if (config.identityFile) args.push("-i", config.identityFile);

  const target = config.user ? `${config.user}@${config.host}` : config.host;
  const remoteCmd = config.remoteWorkdir
    ? `cd ${shellQuote(config.remoteWorkdir)} && sh -lc ${shellQuote(command)}`
    : `sh -lc ${shellQuote(command)}`;
  args.push(target, remoteCmd);
  return args;
}

/** Executes commands in an isolated remote SSH host via non-interactive BatchMode SSH. */
export class SshSandboxEngine {
  constructor(private readonly run: CommandRunner = executeProgram) {}

  async execute(options: SandboxExecutionOptions): Promise<SandboxExecutionResult> {
    const config = options.sshConfig ?? (process.env.VIPER_SSH_SANDBOX_HOST
      ? {
          host: process.env.VIPER_SSH_SANDBOX_HOST,
          ...(process.env.VIPER_SSH_SANDBOX_USER ? { user: process.env.VIPER_SSH_SANDBOX_USER } : {}),
          ...(process.env.VIPER_SSH_SANDBOX_DIR ? { remoteWorkdir: process.env.VIPER_SSH_SANDBOX_DIR } : {}),
        }
      : undefined);
    if (!config?.host) {
      throw new Error("SSH sandbox requested, but no sshConfig.host or VIPER_SSH_SANDBOX_HOST is configured.");
    }

    const args = buildSshArgs(config, options.command);
    const started = Date.now();
    const result = await this.run("ssh", args, {
      timeoutMs: options.timeoutMs,
      maxBufferBytes: options.maxBufferBytes,
      signal: options.signal,
    });
    return {
      ...result,
      durationMs: Date.now() - started,
      engine: "ssh",
      command: options.command,
      cancelled: result.cancelled ?? false,
      sandboxed: true,
    };
  }
}
