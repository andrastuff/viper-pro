import type { Page } from "playwright-core";
import path from "node:path";
import fs from "node:fs/promises";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { checkUrl } from "./guard.js";
import { getSharedBrowserPool } from "./pool.js";
import { settlePage } from "./screenshot.js";
import { workspacePath } from "../tools/os/workspace.js";
import { shellEnvironment } from "../tools/os/shell-environment.js";

/**
 * browser_record: records a web page (a URL, or a self-contained HTML mockup from the workspace) as an MP4 while a short script
 * of actions plays: smooth scrolls, hovers, clicks, waits. CSS/JS animations are captured as they run. Playwright writes a
 * variable-frame-rate WebM; ffmpeg trims the page-load part and converts it to constant-fps H.264 that editors and social
 * platforms accept. No audio (add narration with ffmpeg afterwards).
 */
export type RecordAction =
  | { type: "wait"; ms: number }
  | { type: "scroll"; to: "top" | "bottom" | number | string; durationMs?: number | undefined }
  | { type: "hover"; selector: string }
  | { type: "click"; selector: string };

export interface RecordOptions {
  url?: string | undefined;
  htmlPath?: string | undefined;
  name?: string | undefined;
  width?: number | undefined;
  height?: number | undefined;
  fps?: number | undefined;
  actions?: readonly RecordAction[] | undefined;
  timeoutMs?: number | undefined;
  outputDir?: string | undefined;
  workspaceRoot?: string | undefined;
  allowPrivateForTesting?: boolean | undefined;
  signal?: AbortSignal | undefined;
}

export interface RecordResult { path: string; width: number; height: number; fps: number; durationMs: number; source: string }

export const MAX_RECORD_MS = 120_000;
const MAX_HTML_BYTES = 5 * 1024 * 1024;

const even = (value: number) => Math.max(2, Math.floor(value / 2) * 2);
const videoName = (name?: string) => { const base = path.basename(name || `record-${randomUUID().slice(0, 8)}`).replace(/\.(mp4|webm)$/i, ""); return `${base}.mp4`; };

/** Total scripted time, so a recording cannot run for minutes by accident. */
export function scriptDuration(actions: readonly RecordAction[]): number {
  return actions.reduce((total, action) => total + (action.type === "wait" ? action.ms : action.type === "scroll" ? action.durationMs ?? 3000 : 400), 0);
}

/**
 * Smooth scroll driven by requestAnimationFrame with ease-in-out, so it looks the same in every recording. Kept as a string:
 * a bundler (tsx/esbuild keepNames) would inject helpers such as __name into a function that does not exist in the page.
 */
const SCROLL_SCRIPT = `async ({ to, durationMs }) => {
  const root = document.scrollingElement || document.documentElement;
  const max = root.scrollHeight - window.innerHeight;
  let target = to === "top" ? 0 : to === "bottom" ? max : typeof to === "number" ? to : NaN;
  if (Number.isNaN(target)) {
    const element = document.querySelector(String(to));
    if (!element) throw new Error("Selector not found: " + String(to));
    target = element.getBoundingClientRect().top + root.scrollTop;
  }
  const start = root.scrollTop, distance = Math.max(0, Math.min(max, target)) - start, began = performance.now();
  await new Promise(resolve => {
    const step = now => {
      const t = Math.min(1, (now - began) / durationMs), eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      root.scrollTop = start + distance * eased;
      if (t < 1) requestAnimationFrame(step); else resolve();
    };
    requestAnimationFrame(step);
  });
}`;

async function smoothScroll(page: Page, to: "top" | "bottom" | number | string, durationMs: number) {
  await page.evaluate(`(${SCROLL_SCRIPT})(${JSON.stringify({ to, durationMs })})`);
}

async function play(page: Page, actions: readonly RecordAction[], signal?: AbortSignal) {
  for (const action of actions) {
    signal?.throwIfAborted();
    if (action.type === "wait") await page.waitForTimeout(action.ms);
    else if (action.type === "scroll") await smoothScroll(page, action.to, action.durationMs ?? 3000);
    else if (action.type === "hover") { await page.hover(action.selector, { timeout: 5000 }); await page.waitForTimeout(400); }
    else { await page.click(action.selector, { timeout: 5000 }); await page.waitForTimeout(400); }
  }
}

async function loadSource(page: Page, options: RecordOptions, root: string, timeoutMs: number): Promise<string> {
  if (options.htmlPath) {
    const file = await workspacePath(root, options.htmlPath);
    const stat = await fs.stat(file);
    if (stat.size > MAX_HTML_BYTES) throw new Error("HTML mockup exceeds 5 MiB");
    // setContent: the URL guard blocks file:// by design. Assets must be inline, data: URLs or public https URLs.
    await page.setContent(await fs.readFile(file, "utf8"), { timeout: timeoutMs, waitUntil: "load" });
    return path.relative(root, file).replace(/\\/g, "/");
  }
  if (!options.url) throw new Error("Provide url or htmlPath");
  const safeUrl = await checkUrl(options.url, { allowPrivateForTesting: options.allowPrivateForTesting });
  await page.goto(safeUrl, { timeout: timeoutMs, waitUntil: "domcontentloaded" });
  return safeUrl;
}

export function ffmpegArgs(input: string, output: string, offsetMs: number, fps: number, width: number, height: number): string[] {
  return ["-y", "-loglevel", "error", "-ss", (offsetMs / 1000).toFixed(3), "-i", input,
    "-vf", `fps=${fps},scale=${width}:${height}:flags=lanczos,format=yuv420p`, "-an",
    "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-movflags", "+faststart", output];
}

function runFfmpeg(args: string[], signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.VIPER_FFMPEG || "ffmpeg", args, { env: shellEnvironment(), windowsHide: true, signal });
    let stderr = "";
    child.stderr.on("data", chunk => { stderr = (stderr + String(chunk)).slice(-2000); });
    child.on("error", error => reject(new Error(`ffmpeg is required for browser_record (${error.message}). Install ffmpeg or set VIPER_FFMPEG.`)));
    child.on("close", code => (code === 0 ? resolve() : reject(new Error(`ffmpeg failed (${code}): ${stderr.trim()}`))));
  });
}

export async function recordPage(options: RecordOptions): Promise<RecordResult> {
  const actions = options.actions ?? [{ type: "wait", ms: 3000 }];
  const scripted = scriptDuration(actions);
  if (scripted > MAX_RECORD_MS) throw new Error(`Recording script is ${scripted} ms; the limit is ${MAX_RECORD_MS} ms`);
  const root = options.workspaceRoot ?? process.cwd();
  const width = even(options.width ?? 1280), height = even(options.height ?? 720), fps = options.fps ?? 30;
  const outDir = await workspacePath(root, options.outputDir ?? "output/browser");
  await fs.mkdir(outDir, { recursive: true });
  const target = await workspacePath(root, path.join(outDir, videoName(options.name)));
  const temporary = await fs.mkdtemp(path.join(outDir, ".record-"));
  try {
    const began = Date.now();
    const captured = await getSharedBrowserPool().withPage(async page => {
      const source = await loadSource(page, options, root, options.timeoutMs ?? 30_000);
      await settlePage(page);
      const offsetMs = Date.now() - began, start = Date.now();
      await play(page, actions, options.signal);
      return { source, offsetMs, durationMs: Date.now() - start, video: page.video() };
    }, { signal: options.signal, allowPrivateForTesting: options.allowPrivateForTesting, viewport: { width, height }, recordVideoDir: temporary });
    const webm = await captured.video?.path();
    if (!webm) throw new Error("The browser did not produce a video");
    await runFfmpeg(ffmpegArgs(webm, target, captured.offsetMs, fps, width, height), options.signal);
    return { path: path.relative(root, target).replace(/\\/g, "/"), width, height, fps, durationMs: captured.durationMs, source: captured.source };
  } finally {
    await fs.rm(temporary, { recursive: true, force: true }).catch(() => undefined);
  }
}
