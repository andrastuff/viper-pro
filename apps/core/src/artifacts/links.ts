import { createHmac, timingSafeEqual } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { workspacePath } from "../tools/os/workspace.js";

/** Downloadable workspace outputs. Links are HMAC-signed claims; access still requires login + workspace membership. */
export const ARTIFACT_TYPES: Readonly<Record<string, string>> = Object.freeze({
  pdf: "application/pdf", csv: "text/csv; charset=utf-8", txt: "text/plain; charset=utf-8", md: "text/markdown; charset=utf-8",
  json: "application/json", html: "text/html; charset=utf-8", zip: "application/zip",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", svg: "image/svg+xml",
  mp3: "audio/mpeg", wav: "audio/wav", mp4: "video/mp4",
});
/** Types a browser may show inline on explicit request; html/svg/text are always downloaded. */
export const INLINE_TYPES: ReadonlySet<string> = new Set(["pdf", "png", "jpg", "jpeg", "webp", "mp3", "wav", "mp4"]);
export const MAX_ARTIFACT_BYTES = 256 * 1024 * 1024;
const OUTPUT_DIR = "output";

export interface ArtifactClaim { readonly w: string; readonly p: string }
export interface ArtifactFile { readonly absolute: string; readonly relPath: string; readonly name: string; readonly ext: string; readonly mime: string; readonly bytes: number }
export interface PublishedArtifact { readonly name: string; readonly path: string; readonly mime: string; readonly bytes: number; readonly downloadUrl: string; readonly expiresAt: string }
export interface ArtifactContext { readonly workspaceId: string; readonly actorId: string; readonly root: string }

/**
 * Compact token (27 chars, fits Fastify's 100-char param limit): 4-byte expiry (unix seconds) + 16-byte HMAC over
 * workspace id, relative path and expiry. Workspace id and path travel in the URL, so the file name stays visible.
 */
export function artifactSigner(secret: Uint8Array, ttlMs = 7 * 24 * 3600_000, now: () => number = Date.now) {
  if (secret.length < 16) throw new Error("Artifact link secret is too short");
  const key = createHmac("sha256", secret).update("viper-pro/artifact-links/v1").digest();
  const mac = (claim: ArtifactClaim, expiry: number) => createHmac("sha256", key).update(`${claim.w}\n${claim.p}\n${expiry}`).digest().subarray(0, 16);
  return Object.freeze({
    ttlMs, now,
    sign(claim: ArtifactClaim): { token: string; expiresAt: number } {
      const expiry = Math.floor((now() + ttlMs) / 1000), head = Buffer.alloc(4);
      head.writeUInt32BE(expiry);
      return { token: Buffer.concat([head, mac(claim, expiry)]).toString("base64url"), expiresAt: expiry * 1000 };
    },
    /** Returns the expiry (ms) when the signature matches this workspace+path; expiry itself is checked by the caller (410 vs 404). */
    verify(claim: ArtifactClaim, token: string): number | undefined {
      if (!/^[A-Za-z0-9_-]{27}$/.test(token)) return undefined;
      const raw = Buffer.from(token, "base64url");
      if (raw.length !== 20) return undefined;
      const expiry = raw.readUInt32BE(0), expected = mac(claim, expiry);
      return timingSafeEqual(raw.subarray(4), expected) ? expiry * 1000 : undefined;
    },
  });
}
export type ArtifactSigner = ReturnType<typeof artifactSigner>;

/** The file exists in the workspace but outside output/: nothing was published and nothing is broken. */
export class OutsideOutputError extends Error {}

async function outsideOutput(root: string, candidate: string): Promise<boolean> {
  const canonical = await workspacePath(root, path.resolve(root, candidate)).catch(() => undefined);
  if (canonical === undefined || !isInside(path.resolve(root), canonical) || isInside(path.resolve(root, OUTPUT_DIR), canonical)) return false;
  return fs.stat(canonical).then(stat => stat.isFile(), () => false);
}

function validateArtifactRelPath(candidate: string, relPath: string): void {
  if (path.isAbsolute(candidate) || relPath.startsWith("../")) {
    throw new Error("Only files inside the workspace output/ folder can be downloaded");
  }
  if (relPath.split("/")[0] !== OUTPUT_DIR || relPath === OUTPUT_DIR) {
    throw new Error("Only files inside the workspace output/ folder can be downloaded");
  }
}

function validateCanonicalPath(expected: string, canonical: string, output: string): void {
  if (!samePath(expected, canonical) || !isInside(output, canonical)) {
    throw new Error("Linked artifact paths are not supported");
  }
}

/** Only regular files under <workspace>/output with an allowed extension; symlinks/junctions that leave the folder are rejected. */
export async function resolveArtifact(workspaceRoot: string, candidate: string): Promise<ArtifactFile> {
  // The workspace itself may sit behind a link (macOS /var, Windows short names); only links inside it are rejected.
  const root = await fs.realpath(workspaceRoot);
  const relPath = path.posix.normalize(candidate.replaceAll("\\", "/")).replace(/^\.\//, "");
  try { validateArtifactRelPath(candidate, relPath); }
  catch (error) {
    if (await outsideOutput(root, candidate)) throw new OutsideOutputError((error as Error).message);
    throw error;
  }
  const ext = path.extname(relPath).slice(1).toLowerCase(), mime = ARTIFACT_TYPES[ext];
  if (!mime) throw new Error(`File type .${ext || "?"} is not downloadable`);
  const expected = path.resolve(root, relPath);
  const canonical = await workspacePath(root, expected);
  const output = path.resolve(root, OUTPUT_DIR);
  validateCanonicalPath(expected, canonical, output);
  const stat = await fs.stat(canonical);
  if (!stat.isFile()) throw new Error("Artifact is not a file");
  if (stat.size > MAX_ARTIFACT_BYTES) throw new Error("Artifact exceeds the download size limit");
  return { absolute: canonical, relPath, name: path.posix.basename(relPath), ext, mime, bytes: stat.size };
}

/** URL shape: /files/<workspaceId>/<token>/<path under output/>, e.g. /files/3f2a.../AAAB.../docs/memo.pdf */
export function artifactUrl(workspaceId: string, token: string, relPath: string, basePath = "/files") {
  const underOutput = relPath.slice(OUTPUT_DIR.length + 1).split("/").map(encodeURIComponent).join("/");
  return `${basePath}/${encodeURIComponent(workspaceId)}/${token}/${underOutput}`;
}

export async function publishArtifact(signer: ArtifactSigner, context: ArtifactContext, candidate: string, basePath = "/files"): Promise<PublishedArtifact> {
  const file = await resolveArtifact(context.root, candidate);
  const { token, expiresAt } = signer.sign({ w: context.workspaceId, p: file.relPath });
  return { name: file.name, path: file.relPath, mime: file.mime, bytes: file.bytes,
    downloadUrl: artifactUrl(context.workspaceId, token, file.relPath, basePath), expiresAt: new Date(expiresAt).toISOString() };
}

/** Adds downloadUrl to `artifacts[].path` entries of a tool/skill result and returns the published list (failures are reported, not thrown). */
export async function attachDownloads(result: unknown, publish: (relPath: string) => Promise<PublishedArtifact>) {
  const artifacts = result !== null && typeof result === "object" ? (result as { artifacts?: unknown }).artifacts : undefined;
  if (!Array.isArray(artifacts)) return { result, downloads: [] as PublishedArtifact[] };
  const downloads: PublishedArtifact[] = [];
  const enriched = await Promise.all(artifacts.map(async item => {
    const relPath = item !== null && typeof item === "object" ? (item as { path?: unknown }).path : undefined;
    if (typeof relPath !== "string") return item;
    try { const published = await publish(relPath); downloads.push(published); return { ...item, name: published.name, downloadUrl: published.downloadUrl, expiresAt: published.expiresAt }; }
    catch (error) { return { ...item, downloadError: error instanceof Error ? error.message.slice(0, 160) : "not downloadable" }; }
  }));
  return { result: { ...(result as Record<string, unknown>), artifacts: enriched }, downloads };
}

function samePath(first: string, second: string) {
  return process.platform === "win32" ? first.toLowerCase() === second.toLowerCase() : first === second;
}
function isInside(parent: string, child: string) {
  const relative = path.relative(parent, child);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}
