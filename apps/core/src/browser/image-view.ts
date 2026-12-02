import type { Page } from "playwright-core";
import path from "node:path";
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { getSharedBrowserPool } from "./pool.js";
import { workspacePath } from "../tools/os/workspace.js";
import { MAX_ATTACHED_IMAGE_BYTES } from "../server/image-result.js";

/**
 * os_image_read: lets the agent look at workspace images (generated PNGs, user uploads, rendered PDF pages).
 * browser_screenshot cannot do this: the URL guard rejects file:// and loopback hosts by design. Bytes are read through
 * workspacePath (no escape from the workspace), embedded as data: URLs in a blank page (no network), and captured as a
 * model-sized JPEG next to a uuid name, which image-result.ts attaches as one image block (<= 150 KB). Supports both a
 * single image (with optional crop) and a labeled 2..9 image montage grid so multi-page inspections share one image slot.
 */
const MIME: Record<string, string> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
  ".bmp": "image/bmp", ".svg": "image/svg+xml", ".avif": "image/avif", ".ico": "image/x-icon",
};
export const MAX_SOURCE_IMAGE_BYTES = 25 * 1024 * 1024;
export const MAX_MONTAGE_IMAGES = 9;
export const PREVIEW_DIR = path.join("output", ".viper-preview");

export interface ImageReadOptions {
  path?: string | undefined;
  paths?: readonly string[] | undefined;
  columns?: number | undefined;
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
export interface MontageTile {
  index: number; path: string; mime: string; bytes: number; width: number; height: number;
}
export interface MontageReadResult {
  mode: "montage"; paths: string[]; columns: number; rows: number; tiles: MontageTile[];
  previewWidth: number; previewHeight: number; preview: string; note: string;
}

interface LoadedImage { file: string; mime: string; bytes: number; dataUrl: string }
type Size = { width: number; height: number };
type Crop = { x: number; y: number; width: number; height: number };

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[ch]!));
const clampEdge = (value: number | undefined, fallback: number) => Math.min(1600, Math.max(256, value ?? fallback));
const toRel = (realRoot: string, target: string) => path.relative(realRoot, target).split(path.sep).join("/");

async function loadSourceImage(root: string, targetPath: string): Promise<LoadedImage> {
  const file = await workspacePath(root, targetPath);
  const mime = MIME[path.extname(file).toLowerCase()];
  if (!mime) throw new Error(`Unsupported image type; use one of ${Object.keys(MIME).join(", ")}`);
  const stat = await fs.stat(file);
  if (!stat.isFile()) throw new Error("Image path is not a file");
  if (stat.size > MAX_SOURCE_IMAGE_BYTES) throw new Error("Image is larger than 25 MB");
  const data = (await fs.readFile(file)).toString("base64");
  return { file, mime, bytes: stat.size, dataUrl: `data:${mime};base64,${data}` };
}

async function allocatePreview(root: string): Promise<string> {
  const previewDir = await workspacePath(root, PREVIEW_DIR);
  await fs.mkdir(previewDir, { recursive: true });
  return path.join(previewDir, `${randomUUID()}.preview.jpg`);
}

async function captureUnderLimit(page: Page, preview: string, w: number, h: number): Promise<boolean> {
  for (const quality of [80, 65, 50]) {
    await page.screenshot({ path: preview, type: "jpeg", quality, clip: { x: 0, y: 0, width: w, height: h } });
    if ((await fs.stat(preview)).size <= MAX_ATTACHED_IMAGE_BYTES) return true;
  }
  return false;
}

async function captureWithDownscale<T extends { w: number; h: number }>(
  page: Page,
  preview: string,
  initialEdge: number,
  renderAt: (edge: number) => Promise<T>,
): Promise<T> {
  let edge = initialEdge;
  try {
    for (let attempt = 0; attempt < 6; attempt++) {
      const frame = await renderAt(edge);
      if (await captureUnderLimit(page, preview, frame.w, frame.h)) return frame;
      edge = Math.round(edge * 0.75);
    }
    throw new Error("Could not produce a preview under the attachment size limit");
  } catch (error) {
    await fs.unlink(preview).catch(() => undefined);
    throw error;
  }
}

function validateOptions(options: ImageReadOptions): { kind: "single"; path: string } | { kind: "montage"; paths: readonly string[] } {
  const hasSingle = typeof options.path === "string" && options.path.length > 0;
  const hasMany = Array.isArray(options.paths) && options.paths.length > 0;
  if (hasSingle === hasMany) throw new Error("Provide either 'path' or 'paths', not both");
  if (hasMany) {
    if (options.crop) throw new Error("crop is only supported when reading a single image 'path'");
    if (options.paths!.length < 2 || options.paths!.length > MAX_MONTAGE_IMAGES) {
      throw new Error(`paths requires between 2 and ${MAX_MONTAGE_IMAGES} images`);
    }
    return { kind: "montage", paths: options.paths! };
  }
  return { kind: "single", path: options.path! };
}

export async function readImage(options: ImageReadOptions): Promise<ImageReadResult | MontageReadResult> {
  const mode = validateOptions(options);
  return mode.kind === "montage" ? readMontage(mode.paths, options) : readSingle(mode.path, options);
}

async function readSingle(targetPath: string, options: ImageReadOptions): Promise<ImageReadResult> {
  const root = options.workspaceRoot ?? process.cwd();
  const source = await loadSourceImage(root, targetPath);
  const preview = await allocatePreview(root);
  const startEdge = clampEdge(options.maxEdge, 1024);

  return getSharedBrowserPool().withPage(async page => {
    await page.setContent(`<!doctype html><html><body style="margin:0;background:#808080;overflow:hidden">`
      + `<div id="f" style="position:relative;overflow:hidden"><img id="i" style="position:absolute;left:0;top:0;display:block"></div></body></html>`);
    const natural = await page.evaluate(async (src: string) => {
      const img = document.getElementById("i") as HTMLImageElement;
      img.src = src; await img.decode();
      return { width: img.naturalWidth, height: img.naturalHeight };
    }, source.dataUrl);
    if (!natural.width || !natural.height) throw new Error("Image could not be decoded");
    const crop = clampCrop(options.crop, natural.width, natural.height);
    const frame = await captureWithDownscale(page, preview, startEdge, edge => layoutFrame(page, crop, natural, edge));
    const real = await fs.realpath(root);
    const full = crop.x === 0 && crop.y === 0 && crop.width === natural.width && crop.height === natural.height;
    return {
      path: toRel(real, source.file), mime: source.mime, bytes: source.bytes, width: natural.width, height: natural.height, ...(full ? {} : { crop }),
      previewWidth: frame.w, previewHeight: frame.h, preview: toRel(real, preview), note: previewNote(frame.scale),
    };
  }, { signal: options.signal });
}

function buildMontageHtml(sources: readonly LoadedImage[], realRoot: string, cols: number, rows: number): string {
  const tilesHtml = sources.map((src, idx) => {
    const label = `[${idx + 1}] ${escapeHtml(path.basename(src.file) || toRel(realRoot, src.file))}`;
    return `<div class="tile"><div class="lbl">${label}</div><div class="box"><img data-idx="${idx}"></div></div>`;
  }).join("");
  return `<!doctype html><html><head><style>`
    + `*{box-sizing:border-box}html,body{height:100%}body{margin:0;padding:8px;background:#e5e7eb;font-family:Arial,sans-serif;overflow:hidden}`
    + `#g{display:grid;grid-template-columns:repeat(${cols},minmax(0,1fr));grid-template-rows:repeat(${rows},minmax(0,1fr));gap:8px;width:100%;height:100%}`
    + `.tile{background:#fff;border:1px solid #cbd5e1;border-radius:4px;overflow:hidden;display:flex;flex-direction:column;min-width:0;min-height:0}`
    + `.lbl{background:#0f172a;color:#fff;font-size:11px;line-height:16px;padding:2px 6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`
    + `.box{flex:1;display:flex;align-items:center;justify-content:center;padding:4px;min-height:0;background:#f8fafc}`
    + `img{width:100%;height:100%;object-fit:contain;display:block}`  // every tile fits its cell: nothing is cut off
    + `</style></head><body><div id="g">${tilesHtml}</div></body></html>`;
}

function montageViewport(sizes: readonly Size[], cols: number, rows: number, edge: number): { w: number; h: number } {
  const ratios = sizes.map(s => Math.min(1.8, Math.max(0.55, s.height / Math.max(1, s.width))));
  const maxRatio = Math.max(...ratios, 1);
  const gridRatio = (rows * maxRatio) / Math.max(1, cols);
  if (gridRatio >= 1) return { w: Math.max(200, Math.round(edge / gridRatio)), h: edge };
  return { w: edge, h: Math.max(200, Math.round(edge * gridRatio)) };
}

async function readMontage(targetPaths: readonly string[], options: ImageReadOptions): Promise<MontageReadResult> {
  const root = options.workspaceRoot ?? process.cwd();
  const realRoot = await fs.realpath(root);
  const sources = await Promise.all(targetPaths.map(item => loadSourceImage(root, item)));
  const preview = await allocatePreview(root);
  const cols = Math.min(sources.length, Math.max(1, options.columns ?? (sources.length <= 4 ? 2 : 3)));
  const rows = Math.ceil(sources.length / cols);
  const startEdge = clampEdge(options.maxEdge, 1400);

  return getSharedBrowserPool().withPage(async page => {
    await page.setContent(buildMontageHtml(sources, realRoot, cols, rows));
    const sizes = await page.evaluate(async (urls: string[]) => {
      const imgs = [...document.querySelectorAll<HTMLImageElement>("img[data-idx]")];
      return Promise.all(imgs.map(async (img, idx) => {
        img.src = urls[idx]!; await img.decode();
        return { width: img.naturalWidth, height: img.naturalHeight };
      }));
    }, sources.map(src => src.dataUrl));
    if (sizes.some(size => !size.width || !size.height)) throw new Error("One or more images could not be decoded");
    const frame = await captureWithDownscale(page, preview, startEdge, async edge => {
      const dims = montageViewport(sizes, cols, rows, edge);
      await page.setViewportSize({ width: dims.w, height: dims.h });
      return dims;
    });
    const tiles: MontageTile[] = sources.map((src, idx) => ({
      index: idx + 1, path: toRel(realRoot, src.file), mime: src.mime, bytes: src.bytes,
      width: sizes[idx]!.width, height: sizes[idx]!.height,
    }));
    return {
      mode: "montage", paths: tiles.map(t => t.path), columns: cols, rows, tiles,
      previewWidth: frame.w, previewHeight: frame.h, preview: toRel(realRoot, preview),
      note: `Montage grid (${cols}x${rows} of ${tiles.length} images). Pass path + crop to inspect small details at full resolution.`,
    };
  }, { signal: options.signal });
}

/** Sizes the viewport and positions the image so the crop fills it at most maxEdge pixels wide/high. */
async function layoutFrame(page: Page, crop: Crop, natural: Size, maxEdge: number) {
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

function previewNote(scale: number): string {
  return scale < 1 ? `Preview is downscaled ${Math.round(scale * 100)}%; pass crop to inspect small text at full resolution.` : "Preview at full resolution.";
}

function clampCrop(crop: ImageReadOptions["crop"], width: number, height: number) {
  if (!crop) return { x: 0, y: 0, width, height };
  const x = Math.min(Math.max(0, Math.floor(crop.x)), width - 1), y = Math.min(Math.max(0, Math.floor(crop.y)), height - 1);
  return { x, y, width: Math.max(1, Math.min(Math.floor(crop.width), width - x)), height: Math.max(1, Math.min(Math.floor(crop.height), height - y)) };
}
