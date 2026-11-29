import type { CloudSandboxConfig, SandboxExecutionOptions, SandboxExecutionResult } from "./types.js";

type Fetcher = typeof fetch;

/** The endpoint from the call, else from VIPER_CLOUD_SANDBOX_URL (+ optional _TOKEN); never a half-configured one. */
function resolveConfig(options: SandboxExecutionOptions): CloudSandboxConfig {
  const url = process.env.VIPER_CLOUD_SANDBOX_URL;
  const fromEnv: CloudSandboxConfig | undefined = url
    ? { endpoint: url, ...(process.env.VIPER_CLOUD_SANDBOX_TOKEN ? { token: process.env.VIPER_CLOUD_SANDBOX_TOKEN } : {}) }
    : undefined;
  const cfg = options.cloudConfig ?? fromEnv;
  if (!cfg?.endpoint) throw new Error("Cloud sandbox requested, but no cloudConfig.endpoint or VIPER_CLOUD_SANDBOX_URL is configured.");
  return cfg;
}

/** Commands and tokens travel over https only; plain http is allowed for a runner on this machine. */
function parseEndpoint(endpoint: string): URL {
  const parsed = new URL(endpoint);
  if (parsed.protocol !== "https:" && parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
    throw new Error("Cloud sandbox endpoint must use https:// (except localhost)");
  }
  return parsed;
}

interface CloudReply { stdout?: string; stderr?: string; exitCode?: number; timedOut?: boolean; sandboxId?: string }

function toResult(options: SandboxExecutionOptions, data: CloudReply, started: number): SandboxExecutionResult {
  return {
    engine: "cloud",
    command: options.command,
    stdout: data.stdout ?? "",
    stderr: data.stderr ?? "",
    exitCode: typeof data.exitCode === "number" ? data.exitCode : 0,
    durationMs: Date.now() - started,
    timedOut: Boolean(data.timedOut),
    cancelled: false,
    sandboxed: true,
    ...(data.sandboxId ? { containerId: data.sandboxId } : {}),
  };
}

/**
 * Executes commands on an ephemeral remote cloud sandbox endpoint (e.g. Modal, Daytona,
 * or custom HTTP runner) so heavy/untrusted workloads never consume local host resources.
 */
export class CloudSandboxEngine {
  constructor(private readonly fetcher: Fetcher = fetch) {}

  async execute(options: SandboxExecutionOptions): Promise<SandboxExecutionResult> {
    const cfg = resolveConfig(options);
    const parsed = parseEndpoint(cfg.endpoint);
    const timeoutMs = options.timeoutMs ?? 60_000;
    const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);

    const started = Date.now();
    const res = await this.fetcher(parsed.toString(), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(cfg.token ? { authorization: `Bearer ${cfg.token}` } : {}),
      },
      body: JSON.stringify({
        command: options.command,
        ...(options.cwd ? { cwd: options.cwd } : {}),
        timeoutMs,
        ...(cfg.provider ? { provider: cfg.provider } : {}),
      }),
      signal,
    });
    if (!res.ok) throw new Error(`Cloud sandbox failed (HTTP ${res.status}): ${(await res.text()).slice(0, 240)}`);
    return toResult(options, (await res.json()) as CloudReply, started);
  }
}
