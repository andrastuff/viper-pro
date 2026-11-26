import { NextResponse } from "next/server";
import fs from "node:fs/promises";
import path from "node:path";
import { pruneInputDirectory } from "./cleanup";

const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
const ALLOWED_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".mp4", ".mov", ".webm", ".mkv", ".avi"]);
const VIDEO_EXTS = new Set([".mp4", ".mov", ".webm", ".mkv", ".avi"]);

class AttachmentError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function findWorkspaceRoot(): string {
  let cur = process.cwd();
  for (let i = 0; i < 4; i++) {
    if (path.basename(cur) === "apps") {
      return path.dirname(cur);
    }
    cur = path.dirname(cur);
  }
  return path.resolve(process.cwd(), "..", "..");
}

function sanitizeFileName(rawName?: string, defaultExt = ".png"): { base: string; ext: string } {
  const name = (rawName || "attachment").trim();
  const rawExt = path.extname(name);
  const ext = (rawExt || defaultExt).toLowerCase();
  if (!ALLOWED_EXTS.has(ext)) {
    throw new AttachmentError(`Unsupported attachment extension: ${ext}`, 400);
  }
  const base = path.basename(name, rawExt).replace(/[^a-zA-Z0-9_-]/g, "_").replace(/^_+|_+$/g, "").slice(0, 64);
  return { base: base || "attachment", ext };
}

function validateBufferSize(length: number): void {
  if (length === 0) throw new AttachmentError("Empty attachment data", 400);
  if (length > MAX_ATTACHMENT_BYTES) throw new AttachmentError("Attachment exceeds 50 MB limit", 413);
}

async function parseMultipartAttachment(request: Request) {
  const formData = await request.formData();
  const file = formData.get("file");
  if (!(file instanceof File)) throw new AttachmentError("Missing file in form data", 400);
  validateBufferSize(file.size);
  const buffer = Buffer.from(await file.arrayBuffer());
  validateBufferSize(buffer.length);
  const mimeIsVideo = file.type.startsWith("video/");
  const { base, ext } = sanitizeFileName(file.name, mimeIsVideo ? ".mp4" : ".png");
  const isVideo = mimeIsVideo || VIDEO_EXTS.has(ext);
  return { buffer, isVideo, fileName: `${base}_${Date.now()}${ext}` };
}

async function parseBase64Attachment(request: Request) {
  const body = (await request.json()) as { base64?: string; name?: string; mimeType?: string };
  if (!body?.base64 || typeof body.base64 !== "string") {
    throw new AttachmentError("Missing base64 data", 400);
  }
  const rawData = body.base64.includes(",") ? body.base64.split(",")[1] ?? "" : body.base64;
  const buffer = Buffer.from(rawData, "base64");
  validateBufferSize(buffer.length);
  const mimeIsVideo = (body.mimeType || "").startsWith("video/");
  const { base, ext } = sanitizeFileName(body.name, mimeIsVideo ? ".mp4" : ".png");
  const isVideo = mimeIsVideo || VIDEO_EXTS.has(ext);
  return { buffer, isVideo, fileName: `${base}_${Date.now()}${ext}` };
}

async function parseAttachmentPayload(request: Request, contentType: string) {
  if (contentType.includes("multipart/form-data")) {
    return parseMultipartAttachment(request);
  }
  return parseBase64Attachment(request);
}

export async function POST(request: Request) {
  try {
    const contentType = request.headers.get("content-type") || "";
    const { buffer, isVideo, fileName } = await parseAttachmentPayload(request, contentType);

    const root = findWorkspaceRoot();
    const inputDir = path.resolve(root, "input");
    await fs.mkdir(inputDir, { recursive: true });

    const filePath = path.resolve(inputDir, fileName);
    if (!filePath.startsWith(`${inputDir}${path.sep}`)) {
      throw new AttachmentError("Invalid attachment path", 400);
    }
    await fs.writeFile(filePath, buffer);
    void pruneInputDirectory(inputDir, Date.now(), fileName).catch(() => undefined);

    return NextResponse.json({
      ok: true,
      fileName,
      relativePath: `input/${fileName}`,
      fullPath: filePath,
      isVideo,
      size: buffer.length,
    });
  } catch (err: unknown) {
    if (err instanceof AttachmentError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
