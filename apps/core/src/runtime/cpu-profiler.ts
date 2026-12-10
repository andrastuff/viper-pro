import fs from "node:fs";
import inspector from "node:inspector";
import path from "node:path";

/** Off by default. A V8 sampling profile of this process, started and stopped by trigger files, for finding what blocks the event loop. */
export function cpuProfilerEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return /^(1|true|on|yes)$/i.test(env.VIPER_CPU_PROFILE?.trim() ?? "");
}

export interface CpuProfileOptions {
  readonly pollMs?: number;
  /** V8 sampling interval; 500 us resolves the 100 ms+ stretches this exists for without a large overhead. */
  readonly samplingIntervalUs?: number;
  /** A forgotten profile must not grow forever: it is stopped and written after this long. */
  readonly maxDurationMs?: number;
  readonly log?: (event: Record<string, unknown>) => void;
}

/**
 * `<dir>/start` begins a profile, `<dir>/stop` ends it and writes `<dir>/core-<time>.cpuprofile` (Chrome DevTools / speedscope format).
 * Why files and not `node --cpu-prof`: that flag writes only on a clean exit, but Windows stops the core with taskkill /F, and an
 * extra command-line flag also stops the core being recognised as a verified Viper process. The profile holds function names and
 * file paths of this code base, never request or message content. Polling is an async stat every `pollMs`.
 */
export class CpuProfileTrigger {
  private session: inspector.Session | undefined;
  private timer: NodeJS.Timeout | undefined;
  private limit: NodeJS.Timeout | undefined;
  private busy = false;
  private readonly pollMs: number;
  private readonly samplingIntervalUs: number;
  private readonly maxDurationMs: number;
  private readonly log: (event: Record<string, unknown>) => void;

  constructor(private readonly dir: string, options: CpuProfileOptions = {}) {
    this.pollMs = options.pollMs ?? 2000;
    this.samplingIntervalUs = options.samplingIntervalUs ?? 500;
    this.maxDurationMs = options.maxDurationMs ?? 10 * 60_000;
    this.log = options.log ?? (event => console.log(JSON.stringify(event)));
  }

  get running(): boolean { return this.session !== undefined; }

  begin(): void {
    if (this.timer !== undefined) return;
    fs.mkdirSync(this.dir, { recursive: true });
    this.timer = setInterval(() => { void this.poll(); }, this.pollMs);
    this.timer.unref();
  }

  async end(): Promise<void> {
    if (this.timer !== undefined) { clearInterval(this.timer); this.timer = undefined; }
    if (this.running) await this.stopProfile("shutdown");
  }

  private async poll(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      if (!this.running && await this.take("start")) await this.startProfile();
      else if (this.running && await this.take("stop")) await this.stopProfile("trigger");
    } catch (error) {
      this.log({ event: "viper_cpu_profile", state: "failed", reason: error instanceof Error ? error.message.slice(0, 200) : "unknown" });
    } finally { this.busy = false; }
  }

  /** True when the trigger file existed; it is consumed so one touch means one action. */
  private async take(name: "start" | "stop"): Promise<boolean> {
    try { await fs.promises.rm(path.join(this.dir, name)); return true; } catch { return false; }
  }

  private post<T = unknown>(session: inspector.Session, method: string, params?: object): Promise<T> {
    return new Promise((resolve, reject) => session.post(method, params ?? {}, (error, result) => error ? reject(error) : resolve(result as T)));
  }

  private async startProfile(): Promise<void> {
    const session = new inspector.Session();
    session.connect();
    try {
      await this.post(session, "Profiler.enable");
      await this.post(session, "Profiler.setSamplingInterval", { interval: this.samplingIntervalUs });
      await this.post(session, "Profiler.start");
    } catch (error) { session.disconnect(); throw error; }
    this.session = session;
    this.limit = setTimeout(() => { void this.stopProfile("max-duration"); }, this.maxDurationMs);
    this.limit.unref();
    this.log({ event: "viper_cpu_profile", state: "started", samplingIntervalUs: this.samplingIntervalUs });
  }

  private async stopProfile(why: string): Promise<void> {
    const session = this.session;
    if (session === undefined) return;
    this.session = undefined;
    if (this.limit !== undefined) { clearTimeout(this.limit); this.limit = undefined; }
    try {
      const { profile } = await this.post<{ profile: unknown }>(session, "Profiler.stop");
      const file = path.join(this.dir, `core-${new Date().toISOString().replace(/[:.]/g, "-")}.cpuprofile`);
      await fs.promises.writeFile(file, JSON.stringify(profile), "utf8");
      this.log({ event: "viper_cpu_profile", state: "written", why, file: path.basename(file), bytes: (await fs.promises.stat(file)).size });
    } finally {
      try { await this.post(session, "Profiler.disable"); } catch { /* best effort */ }
      session.disconnect();
    }
  }
}
