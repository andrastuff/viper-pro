import type { ToolActivity } from "./types";

/** A file Viper Pro published for download (`downloads[]` of skill_execute / artifact_publish results). */
export interface DownloadItem {
  readonly name: string;
  readonly path: string;
  readonly mime: string;
  readonly bytes: number;
  /** Relative Pro URL, always `/files/...`; fetched through `/viper-api` with the user's Bearer token. */
  readonly downloadUrl: string;
  readonly expiresAt?: string;
  readonly toolId: string;
}

const DOWNLOAD_URL = /^\/files\/[A-Za-z0-9_.%-]{1,96}\/[A-Za-z0-9_-]{27}\/[^?#\s]+$/;
const PREVIEW_MIMES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/svg+xml",
  "image/gif",
  "audio/mpeg",
  "audio/wav",
  "video/mp4",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
  "text/csv",
  "text/tab-separated-values",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/msword",
  "text/plain",
  "text/markdown",
  "application/json",
]);

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

const text = (value: unknown, fallback: string) => (typeof value === "string" ? value : fallback);
const size = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0);

/** Entry with a string name and a Pro `/files/...` URL, or undefined. */
function linkEntry(value: unknown): (Record<string, unknown> & { name: string; downloadUrl: string }) | undefined {
  const item = record(value);
  if (!item || typeof item.name !== "string" || typeof item.downloadUrl !== "string") return undefined;
  return DOWNLOAD_URL.test(item.downloadUrl) ? (item as Record<string, unknown> & { name: string; downloadUrl: string }) : undefined;
}

/** Validates one untrusted entry; anything not shaped like a Pro download link is ignored. */
function toItem(value: unknown, toolId: string): DownloadItem | null {
  const item = linkEntry(value);
  if (!item) return null;
  return {
    name: item.name.slice(0, 200),
    path: text(item.path, item.name),
    mime: text(item.mime, "application/octet-stream"),
    bytes: size(item.bytes),
    downloadUrl: item.downloadUrl,
    ...(typeof item.expiresAt === "string" ? { expiresAt: item.expiresAt } : {}),
    toolId,
  };
}

/** Download entries of a tool result: `downloads[]` at the top level or inside `structuredContent`. */
function toolDownloads(tool: ToolActivity): readonly unknown[] {
  const data = record(tool.resultData);
  const list = data?.downloads ?? record(data?.structuredContent)?.downloads;
  return Array.isArray(list) ? list : [];
}

/** All downloadable files of one assistant message, newest publication per URL wins, original order kept. */
export function extractMessageDownloads(tools: readonly ToolActivity[]): readonly DownloadItem[] {
  const byUrl = new Map<string, DownloadItem>();
  for (const tool of tools) {
    if (tool.status === "failed") continue;
    for (const entry of toolDownloads(tool)) {
      const item = toItem(entry, tool.id);
      if (item) byUrl.set(item.downloadUrl, item);
    }
  }
  return [...byUrl.values()];
}

export function canPreview(item: DownloadItem): boolean {
  if (PREVIEW_MIMES.has(item.mime)) return true;
  return /\.(pdf|png|jpe?g|webp|svg|gif|mp4|webm|mov|xlsx?|csv|tsv|docx?|txt|md|json)$/i.test(item.name);
}

export function isSpreadsheet(name: string, mime?: string): boolean {
  return /\.(xlsx?|csv|tsv)$/i.test(name) || Boolean(mime && /spreadsheet|csv|excel/i.test(mime));
}

export function isWordDoc(name: string, mime?: string): boolean {
  return /\.(docx?)$/i.test(name) || Boolean(mime && /wordprocessing|msword/i.test(mime));
}

export function isPdf(name: string, mime?: string): boolean {
  return /\.pdf$/i.test(name) || mime === "application/pdf";
}

export function isTextDoc(name: string, mime?: string): boolean {
  return /\.(txt|md|json|log|yaml|yml|py|ts|js|sh)$/i.test(name) || Boolean(mime && /text\/|json/i.test(mime));
}

export function isExpired(item: DownloadItem, now = Date.now()): boolean {
  if (!item.expiresAt) return false;
  const at = Date.parse(item.expiresAt);
  return Number.isFinite(at) && at < now;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

/** Short type label for the chip (PDF, XLSX, …) from the file name. */
export function fileTypeLabel(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toUpperCase().slice(0, 5) : "FILE";
}

export function isDownloadUrl(url: string): boolean {
  return DOWNLOAD_URL.test(url);
}
