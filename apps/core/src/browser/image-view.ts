import type { Page } from "playwright-core";
import path from "node:path";
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { getSharedBrowserPool } from "./pool.js";
import { workspacePath } from "../tools/os/workspace.js";
import { MAX_ATTACHED_IMAGE_BYTES } from "../server/image-result.js";

/**
 * os_image_read: lets the agent look at an image that already sits in the workspace (generated PNGs, user uploads).
 * browser_screenshot cannot do this: the URL guard rejects file:// and loopback hosts by design. Here the bytes are read
 * through workspacePath (no escape from the workspace), embedded as a data: URL in a blank page (no network) and captured
 * as a model-sized JPEG next to a uuid name, which image-result.ts attaches as an image block (<= 150 KB).
 */
const MIME: Record<string, string> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
  ".bmp": "image/bmp", ".svg": "image/svg+xml", ".avif": "image/avif", ".ico": "image/x-icon",
};
export const MAX_SOURCE_IMAGE_BYTES = 25 * 1024 * 1024;
export const PREVIEW_DIR = path.join("output", ".viper-preview");

export interface ImageReadOptions {
  path: string;
  maxEdge?: number | undefined;
  crop?: { x: number; y: number; width: number; height: number } | undefined;
  workspaceRoot?: string | undefined;
  signal?: AbortSignal | undefined;
}
export interface ImageReadResult {
  path: string; mime: string; bytes: number; width: number; height: number;
  crop?: { x: number; y: number; width: number; height: number };
  previewWidth: number; previewHeight: number; preview: string; note: string;
}

export async function readImage(options: ImageReadOptions): Promise<ImageReadResult> {
  const root = options.workspaceRoot ?? process.cwd();
  const file = await workspacePath(root, options.path);
  const mime = MIME[path.extname(file).toLowerCase()];
  if (!mime) throw new Error(`Unsupported image type; use one of ${Object.keys(MIME).join(", ")}`);
  const stat = await fs.stat(file);
  if (!stat.isFile()) throw new Error("Image path is not a file");
  if (stat.size > MAX_SOURCE_IMAGE_BYTES) throw new Error("Image is larger than 25 MB");
  const data = (await fs.readFile(file)).toString("base64");
  const previewDir = await workspacePath(root, PREVIEW_DIR);
  await fs.mkdir(previewDir, { recursive: true });
  const preview = path.join(previewDir, `${randomUUID()}.preview.jpg`);
  let maxEdge = Math.min(1600, Math.max(256, options.maxEdge ?? 1024));

  return getSharedBrowserPool().withPage(async page => {
    await page.setContent(`<!doctype html><html><body style="margin:0;background:#808080;overflow:hidden">`
      + `<div id="f" style="position:relative;overflow:hidden"><img id="i" style="position:absolute;left:0;top:0;display:block"></div></body></html>`);
    const natural = await page.evaluate(async (src: string) => {
      const img = document.getElementById("i") as HTMLImageElement;
      img.src = src; await img.decode();
      return { width: img.naturalWidth, height: img.naturalHeight };
    }, `data:${mime};base64,${data}`);
    if (!natural.width || !natural.height) throw new Error("Image could not be decoded");
    const crop = clampCrop(options.crop, natural.width, natural.height);
    for (let attempt = 0; attempt < 6; attempt++) {
      const frame = await layoutFrame(page, crop, natural, maxEdge);
      if (await captureUnderLimit(page, preview, frame.w, frame.h)) {
        const real = await fs.realpath(root);
        const rel = (target: string) => path.relative(real, target).split(path.sep).join("/");
        const full = crop.x === 0 && crop.y === 0 && crop.width === natural.width && crop.height === natural.height;
        return {
          path: rel(file), mime, bytes: stat.size, width: natural.width, height: natural.height, ...(full ? {} : { crop }),
          previewWidth: frame.w, previewHeight: frame.h, preview: rel(preview), note: previewNote(frame.scale),
        };
      }
      maxEdge = Math.round(maxEdge * 0.75);
    }
    await fs.unlink(preview).catch(() => undefined);
    throw new Error("Could not produce a preview under the attachment size limit");
  }, { signal: options.signal });
}

type Crop = { x: number; y: number; width: number; height: number };

/** Sizes the viewport and positions the image so the crop fills it at most maxEdge pixels wide/high. */
async function layoutFrame(page: Page, crop: Crop, natural: { width: number; height: number }, maxEdge: number) {
  const scale = Math.min(1, maxEdge / Math.max(crop.width, crop.height));
  const w = Math.max(1, Math.round(crop.width * scale)), h = Math.max(1, Math.round(crop.height * scale));
  await page.setViewportSize({ width: w, height: h });
  await page.evaluate(({ s, c, nw, nh, w, h }) => {
    const frame = document.getElementById("f") as HTMLDivElement, img = document.getElementById("i") as HTMLImageElement;
    frame.style.width = `${w}px`; frame.style.height = `${h}px`;
    img.style.width = `${nw * s}px`; img.style.height = `${nh * s}px`;
    img.style.left = `${-c.x * s}px`; img.style.top = `${-c.y * s}px`;
  }, { s: scale, c: crop, nw: natural.width, nh: natural.height, w, h });
  return { scale, w, h };
}

/** JPEG at decreasing quality until it fits the attachment limit; false when even the lowest quality is too large. */
async function captureUnderLimit(page: Page, preview: string, w: number, h: number): Promise<boolean> {
  for (const quality of [80, 65, 50]) {
    await page.screenshot({ path: preview, type: "jpeg", quality, clip: { x: 0, y: 0, width: w, height: h } });
    if ((await fs.stat(preview)).size <= MAX_ATTACHED_IMAGE_BYTES) return true;
  }
  return false;
}

function previewNote(scale: number): string {
  return scale < 1 ? `Preview is downscaled ${Math.round(scale * 100)}%; pass crop to inspect small text at full resolution.` : "Preview at full resolution.";
}

function clampCrop(crop: ImageReadOptions["crop"], width: number, height: number) {
  if (!crop) return { x: 0, y: 0, width, height };
  const x = Math.min(Math.max(0, Math.floor(crop.x)), width - 1), y = Math.min(Math.max(0, Math.floor(crop.y)), height - 1);
  return { x, y, width: Math.max(1, Math.min(Math.floor(crop.width), width - x)), height: Math.max(1, Math.min(Math.floor(crop.height), height - y)) };
}
