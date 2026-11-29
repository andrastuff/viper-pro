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
function assertSafe(value: string | undefined, pattern: RegExp, message: string) {
  if (value && !pattern.test(value)) throw new Error(message);
}

const validPort = (port: number) => Number.isInteger(port) && port >= 1 && port <= 65535;

/** Every value that ends up in the ssh argument list must match a strict allow-list (no option or shell injection). */
function validateSshConfig(config: SshSandboxConfig) {
  if (!SAFE_HOST.test(config.host)) throw new Error("Invalid SSH sandbox host");
  assertSafe(config.user, SAFE_USER, "Invalid SSH sandbox user");
  if (config.port !== undefined && !validPort(config.port)) throw new Error("Invalid SSH sandbox port");
  assertSafe(config.identityFile, SAFE_PATH, "Invalid SSH identityFile");
  assertSafe(config.remoteWorkdir, SAFE_PATH, "Invalid SSH remoteWorkdir");
}

export function buildSshArgs(config: SshSandboxConfig, command: string): readonly string[] {
  validateSshConfig(config);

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
