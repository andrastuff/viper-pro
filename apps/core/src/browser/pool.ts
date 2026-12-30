import type { Browser, BrowserContext, Page } from "playwright-core";
import { chromium } from "playwright-core";
import { configureRouting } from "./render-routing.js";
import { shellEnvironment } from "../tools/os/shell-environment.js";
import { ResourceGate } from "../runtime/resource-gate.js";
import { confirmClose } from "./close-deadline.js";
import { DetailedToolError } from "../tools/os/tool-error.js";

const DEFAULT_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const DEFAULT_IDLE_TIMEOUT_MS = 60_000;
// Playwright allows 30s for a graceful exit before forcing termination. Allow the exit event to follow.
const PROCESS_CLOSE_TIMEOUT_MS = 35_000;

/**
 * A raw Playwright launch error is a wall of browser logs that classifies as the generic EXECUTION_FAILED, so the model
 * could not tell a missing browser download from missing OS libraries and retried blindly. Map the two common install
 * faults to an actionable message and keep the original text (trimmed) as the detail.
 */
export function launchFailure(error: unknown): Error {
  const raw = error instanceof Error ? error.message : String(error);
  const missing: string[] = [];
  const execPath = /Executable doesn't exist at ([^\s]+)/.exec(raw)?.[1];
  for (const m of raw.matchAll(/(lib[\w.+-]+\.so[\w.]*): cannot open shared object file/g)) if (!missing.includes(m[1]!)) missing.push(m[1]!);
  if (missing.length) {
    return new DetailedToolError("Browser runtime is missing system libraries, so image rendering cannot start.",
      `Missing shared libraries: ${missing.slice(0, 8).join(", ")}. Install them (Debian/Ubuntu: apt-get install -y --no-install-recommends libatk1.0-0 libatk-bridge2.0-0 libxcomposite1 libxdamage1 libatspi2.0-0) and retry.`);
  }
  if (execPath || /Executable doesn't exist|playwright install/i.test(raw)) {
    return new DetailedToolError("The Playwright browser binary is not installed, so image rendering cannot start.",
      `Install it once on this host: node node_modules/playwright-core/cli.js install chromium-headless-shell (from apps/core). ${execPath ? "Expected path: " + execPath : ""}`.trim());
  }
  return new DetailedToolError("Failed to launch the browser used for image rendering.", raw.replace(/\s+/g, " ").slice(0, 600));
}

export interface BrowserPoolOptions {
  executablePath?: string | undefined;
  channel?: string | undefined;
  headless?: boolean | undefined;
  idleTimeoutMs?: number | undefined;
  allowPrivateForTesting?: boolean | undefined;
  cleanupTimeoutMs?: number | undefined;
}

function pageContextOptions(options: { viewport?: { width: number; height: number } | undefined; recordVideoDir?: string | undefined }) {
  const viewport = options.viewport ?? { width: 1280, height: 800 };
  const recordVideo = options.recordVideoDir ? { recordVideo: { dir: options.recordVideoDir, size: viewport } } : {};
  return { userAgent: DEFAULT_UA, acceptDownloads: false, serviceWorkers: "block" as const, viewport, ...recordVideo };
}

export class BrowserPool {
  private browser: Browser | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private readonly options: BrowserPoolOptions;
  private launchPromise: Promise<Browser> | null = null;
  private readonly gate = new ResourceGate("Browser context", 4);
  private readonly contexts = new Set<BrowserContext>();
  private readonly releases = new Map<BrowserContext, () => void>();

  constructor(options: BrowserPoolOptions = {}) {
    this.options = { headless: true, idleTimeoutMs: DEFAULT_IDLE_TIMEOUT_MS, ...options };
  }

  private resetIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    if (this.gate.active) return;
    const ttl = this.options.idleTimeoutMs || DEFAULT_IDLE_TIMEOUT_MS;
    this.idleTimer = setTimeout(() => {
      // An unconfirmed idle close must never take Pro down: log it; the next browser use launches a fresh process.
      this.close().catch(error => console.error(JSON.stringify({ event: "viper_browser_idle_close_failed",
        message: error instanceof Error ? error.message.slice(0, 200) : "unknown" })));
    }, ttl);
    this.idleTimer.unref();
  }

  /**
   * Chromium refuses to start as root unless the sandbox is disabled
   * ("Running as root without --no-sandbox is not supported"), so a root-owned
   * service could never open a page. Keep the sandbox for every other user.
   */
  private launchSettings() {
    const headless = this.options.headless ?? true;
    const root = typeof process.getuid === "function" && process.getuid() === 0;
    return { headless, timeout: 10000, env: shellEnvironment(), chromiumSandbox: !root,
      args: ["--disable-quic", "--dns-prefetch-disable", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
        ...(root ? ["--no-sandbox", "--disable-setuid-sandbox"] : [])] };
  }

  private async launchCandidate(executablePath?: string, channel?: string): Promise<Browser> {
    const settings = this.launchSettings();
    if (executablePath) {
      return chromium.launch({ ...settings, executablePath });
    }
    if (channel) {
      return chromium.launch({ ...settings, channel });
    }
    return chromium.launch(settings);
  }

  private async tryLaunch(): Promise<Browser> {
    const envExec = this.options.executablePath || process.env.VIPER_BROWSER_EXECUTABLE;
    if (envExec) return this.launchCandidate(envExec);

    const preferredChannel = this.options.channel || "msedge";
    try {
      return await this.launchCandidate(undefined, preferredChannel);
    } catch {
      try {
        return await this.launchCandidate(undefined, "chrome");
      } catch {
        return await this.launchCandidate();
      }
    }
  }

  private async getBrowser(): Promise<Browser> {
    if (this.browser && this.browser.isConnected()) return this.browser;
    if (!this.launchPromise) {
      this.launchPromise = this.tryLaunch().then(b => {
        this.browser = b;
        this.launchPromise = null;
        return b;
      }).catch(err => {
        this.launchPromise = null;
        throw launchFailure(err);
      });
    }
    return this.launchPromise;
  }

  async withPage<T>(fn: (page: Page) => Promise<T>, options: { signal?: AbortSignal | undefined; allowPrivateForTesting?: boolean | undefined;
    /** browser_record: viewport size and a directory Playwright writes the page's video to (finished when the context closes). */
    viewport?: { width: number; height: number } | undefined; recordVideoDir?: string | undefined } = {}): Promise<T> {
    options.signal?.throwIfAborted(); const release = this.gate.reserve(); this.resetIdleTimer();
    let context: BrowserContext | undefined, closing: Promise<void> | undefined;
    const stop = () => closing ??= context?.close() ?? Promise.resolve();
    const abort = () => { void stop().catch(() => undefined); };
    try {
      const browser = await this.getBrowser(); options.signal?.throwIfAborted();
      context = await browser.newContext(pageContextOptions(options));
      this.contexts.add(context); this.releases.set(context, release);
      await configureRouting(context, options.allowPrivateForTesting ?? !!this.options.allowPrivateForTesting, options.signal);
      const page = await context.newPage();
      options.signal?.addEventListener("abort", abort, { once: true }); options.signal?.throwIfAborted();
      return await fn(page);
    } finally {
      options.signal?.removeEventListener("abort", abort);
      if (context) { await confirmClose(stop(), this.options.cleanupTimeoutMs ?? 5000, "Browser context"); this.contexts.delete(context); this.releases.delete(context); }
      release(); this.resetIdleTimer();
    }
  }

  async openPersistentContext(options: {
    viewport?: { width: number; height: number } | undefined;
    allowPrivateForTesting?: boolean | undefined;
    signal?: AbortSignal | undefined;
  } = {}): Promise<{ context: BrowserContext; page: Page; release: () => Promise<void> }> {
    options.signal?.throwIfAborted();
    const releaseGate = this.gate.reserve();
    this.resetIdleTimer();
    let context: BrowserContext | undefined;
    try {
      const browser = await this.getBrowser();
      options.signal?.throwIfAborted();
      context = await browser.newContext({
        userAgent: DEFAULT_UA,
        acceptDownloads: true,
        serviceWorkers: "block",
        viewport: options.viewport ?? { width: 1280, height: 800 },
      });
      this.contexts.add(context);
      await configureRouting(context, options.allowPrivateForTesting ?? !!this.options.allowPrivateForTesting, options.signal);
      const page = await context.newPage();
      const release = async () => {
        if (context) {
          await confirmClose(context.close(), this.options.cleanupTimeoutMs ?? 5000, "Browser session context").catch(() => undefined);
          this.contexts.delete(context);
        }
        releaseGate();
        this.resetIdleTimer();
      };
      return { context, page, release };
    } catch (err) {
      if (context) {
        await context.close().catch(() => undefined);
        this.contexts.delete(context);
      }
      releaseGate();
      this.resetIdleTimer();
      throw err;
    }
  }

  async close(): Promise<void> {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    await this.launchPromise?.catch(() => undefined);
    if (this.browser) {
      const b = this.browser;
      this.browser = null;
      await confirmClose(b.close(), PROCESS_CLOSE_TIMEOUT_MS, "Browser process");
    }
    for (const release of this.releases.values()) release(); this.releases.clear(); this.contexts.clear();
  }
}

let defaultPool: BrowserPool | null = null;

export function getSharedBrowserPool(): BrowserPool {
  return defaultPool ??= new BrowserPool();
}
export async function closeSharedBrowserPool() { if (defaultPool) { await defaultPool.close(); defaultPool = null; } }
