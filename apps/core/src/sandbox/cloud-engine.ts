import type { CloudSandboxConfig, SandboxExecutionOptions, SandboxExecutionResult } from "./types.js";

type Fetcher = typeof fetch;

/**
 * Executes commands on an ephemeral remote cloud sandbox endpoint (e.g. Modal, Daytona,
 * or custom HTTP runner) so heavy/untrusted workloads never consume local host resources.
 */
export class CloudSandboxEngine {
  constructor(private readonly fetcher: Fetcher = fetch) {}

  async execute(options: SandboxExecutionOptions): Promise<SandboxExecutionResult> {
    const cfg: CloudSandboxConfig | undefined = options.cloudConfig ?? (process.env.VIPER_CLOUD_SANDBOX_URL
      ? {
          endpoint: process.env.VIPER_CLOUD_SANDBOX_URL,
          ...(process.env.VIPER_CLOUD_SANDBOX_TOKEN ? { token: process.env.VIPER_CLOUD_SANDBOX_TOKEN } : {}),
        }
      : undefined);

    if (!cfg?.endpoint) {
      throw new Error("Cloud sandbox requested, but no cloudConfig.endpoint or VIPER_CLOUD_SANDBOX_URL is configured.");
    }

    const parsed = new URL(cfg.endpoint);
    if (parsed.protocol !== "https:" && parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
      throw new Error("Cloud sandbox endpoint must use https:// (except localhost)");
    }

    const timeoutMs = options.timeoutMs ?? 60_000;
    const signal = options.signal
      ? AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)])
      : AbortSignal.timeout(timeoutMs);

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

    if (!res.ok) {
      throw new Error(`Cloud sandbox failed (HTTP ${res.status}): ${(await res.text()).slice(0, 240)}`);
    }

    const data = (await res.json()) as {
      stdout?: string;
      stderr?: string;
      exitCode?: number;
      timedOut?: boolean;
      sandboxId?: string;
    };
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
}
