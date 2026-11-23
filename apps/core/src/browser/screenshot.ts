import path from "node:path";
import fs from "node:fs/promises";
import { checkUrl } from "./guard.js";
import { getSharedBrowserPool } from "./pool.js";
import { randomUUID } from "node:crypto";
import { workspacePath } from "../tools/os/workspace.js";


export interface ScreenshotOptions {
  url: string;
  name?: string | undefined;
  fullPage?: boolean | undefined;
  selector?: string | undefined;
  timeoutMs?: number | undefined;
  outputDir?: string | undefined;
  allowPrivateForTesting?: boolean | undefined;
  signal?: AbortSignal | undefined;
  workspaceRoot?: string | undefined;
}

export interface ScreenshotResult {
  url: string;
  path: string;
  fullPage: boolean;
}

function sanitizeFileName(name?: string): string {
  const base = path.basename(name || randomUUID() + ".png");
  return base.endsWith(".png") ? base : `${base}.png`;
}

export async function takeScreenshot(options: ScreenshotOptions): Promise<ScreenshotResult> {
  const safeUrl = await checkUrl(options.url, { allowPrivateForTesting: options.allowPrivateForTesting });
  const root = options.workspaceRoot ?? process.cwd();
  const outDir = await workspacePath(root, options.outputDir ?? "output/browser");
  await fs.mkdir(outDir, { recursive: true });

  const fileName = sanitizeFileName(options.name);
  const targetPath = await workspacePath(root, path.join(outDir, fileName));
  const temporary = await fs.mkdtemp(path.join(outDir, ".capture-")), snapshot = path.join(temporary, "frame.png");
  const timeoutMs = options.timeoutMs || 30_000;
  const fullPage = !!options.fullPage;

  const pool = getSharedBrowserPool();
  try { await pool.withPage(async page => {
    await page.goto(safeUrl, { timeout: timeoutMs, waitUntil: "domcontentloaded" });
    if (options.selector) {
      const element = await page.$(options.selector);
      if (!element) throw new Error(`Selector not found: ${options.selector}`);
      await element.screenshot({ path: snapshot });
    } else {
      await page.screenshot({ path: snapshot, fullPage });
    }
  }, { signal: options.signal, allowPrivateForTesting: options.allowPrivateForTesting });
    await fs.rename(snapshot, targetPath);
    return { url: safeUrl, path: path.relative(root, targetPath).replace(/\\/g, "/"), fullPage };
  } finally { await fs.unlink(snapshot).catch(() => undefined); await fs.rmdir(temporary); }
}
