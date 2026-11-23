import type { Page } from "playwright-core";
import path from "node:path";
import fs from "node:fs/promises";
import { checkUrl } from "./guard.js";
import { getSharedBrowserPool } from "./pool.js";
import { randomUUID } from "node:crypto";
import { workspacePath } from "../tools/os/workspace.js";
import { previewPath } from "../server/image-result.js";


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

/**
 * Lets the page finish drawing before a capture: network idle (max 5 s), then running CSS/Web animations (entrance
 * fades such as duluin.com "scroll-reveal"; capped at 3 s because looping animations never finish). Without it the page
 * was captured blank: right after DOMContentLoaded, or mid fade-in.
 */
export async function settlePage(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => undefined);
  await page.evaluate(() => Promise.race([
    Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => undefined))),
    new Promise(resolve => setTimeout(resolve, 3000)),
  ])).catch(() => undefined);
  await page.waitForTimeout(300);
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
    await settlePage(page);
    if (options.selector) {
      const element = await page.$(options.selector);
      if (!element) throw new Error(`Selector not found: ${options.selector}`);
      await element.screenshot({ path: snapshot });
      await element.screenshot({ path: previewPath(snapshot), type: "jpeg", quality: 55, scale: "css" });
    } else {
      await page.screenshot({ path: snapshot, fullPage });
      // Model-sized preview: viewport only, JPEG (see server/image-result.ts for why the PNG is never attached).
      await page.screenshot({ path: previewPath(snapshot), type: "jpeg", quality: 55, scale: "css" });
    }
  }, { signal: options.signal, allowPrivateForTesting: options.allowPrivateForTesting });
    await fs.rename(snapshot, targetPath);
    await fs.rename(previewPath(snapshot), previewPath(targetPath)).catch(() => undefined);
    return { url: safeUrl, path: path.relative(root, targetPath).replace(/\\/g, "/"), fullPage };
  } finally {
    await fs.unlink(snapshot).catch(() => undefined); await fs.unlink(previewPath(snapshot)).catch(() => undefined);
    await fs.rmdir(temporary);
  }
}
