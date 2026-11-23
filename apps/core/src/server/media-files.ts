import fs from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import { workspacePath } from "../tools/os/workspace.js";

/** Internal-only artifact transport. Caller authenticates before dispatch; no public CORS/cache. */
export async function serveMedia(req: IncomingMessage, res: ServerResponse, root: string) {
  const match = /^\/(charts|videos)\/([a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}\.(png|mp4))$/.exec((req.url ?? "").split("?")[0] ?? "");
  if (!match) return false;
  if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405, { Allow: "GET, HEAD" }).end(); return true; }
  try { await sendFile(req, res, root, match[1]!, match[2]!, match[3]!); }
  catch { if (!res.headersSent) res.writeHead(404); res.end(); }
  return true;
}
async function sendFile(req: IncomingMessage, res: ServerResponse, root: string, folder: string, name: string, extension: string) {
  if ((folder === "charts") !== (extension === "png")) throw new Error("Unsupported media type");
  const expected = path.resolve(root, "output", folder, name);
  const canonical = await workspacePath(root, expected);
  if (!samePath(expected, canonical)) throw new Error("Linked media path is unsupported");
  const handle = await fs.open(canonical, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 134217728) throw new Error("Media size exceeds limit");
    const range = byteRange(req.headers.range, stat.size);
    if (range === null) { res.writeHead(416, { "Content-Range": `bytes */${stat.size}` }).end(); return; }
    res.writeHead(range ? 206 : 200, mediaHeaders(extension, stat.size, range));
    if (req.method === "HEAD" || !stat.size) { res.end(); return; }
    await new Promise<void>(resolve => pipeline(handle.createReadStream({ ...range, autoClose: false }), res, () => resolve()));
  } finally { await handle.close(); }
}
function mediaHeaders(extension: string, size: number, range: { start: number; end: number } | undefined) {
  return { "Content-Type": extension === "mp4" ? "video/mp4" : "image/png", "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff", "Accept-Ranges": "bytes", "Content-Length": range ? range.end - range.start + 1 : size,
    ...(range ? { "Content-Range": `bytes ${range.start}-${range.end}/${size}` } : {}) };
}
function samePath(first: string, second: string) {
  return process.platform === "win32" ? first.toLowerCase() === second.toLowerCase() : first === second;
}
export function byteRange(value: string | undefined, size: number) {
  if (value === undefined) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || !size) return null;
  const [start, end] = rangeNumbers(match[1]!, match[2]!, size);
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end >= start && start < size ? { start, end: Math.min(end, size - 1) } : null;
}
function rangeNumbers(first: string, last: string, size: number): [number, number] {
  if (!first) return last && Number(last) > 0 ? [Math.max(0, size - Number(last)), size - 1] : [-1, -1];
  return [Number(first), last ? Number(last) : size - 1];
}
