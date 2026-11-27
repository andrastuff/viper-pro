import { NextResponse, type NextRequest } from "next/server";
import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { standaloneAuth } from "@/lib/auth/session";
import { sessionToken } from "@/lib/auth/session-cookie";
import { pruneInputDirectory } from "./cleanup";

const VIDEO_EXTS = new Set([".mp4", ".mov", ".webm", ".mkv", ".avi"]);
const INLINE_SAFE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".mp4", ".mov", ".webm", ".pdf"]);
const MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
  ".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm", ".mkv": "video/x-matroska", ".avi": "video/x-msvideo",
  ".pdf": "application/pdf", ".txt": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8",
  ".csv": "text/csv; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".zip": "application/zip",
};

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

function sanitizeFileName(rawName?: string, defaultExt = ""): { base: string; ext: string } {
  const name = path.basename((rawName || "attachment").trim());
  const rawExt = path.extname(name);
  const cleanExt = rawExt.toLowerCase().replace(/[^a-z0-9.]/g, "").slice(0, 16);
  const ext = cleanExt || defaultExt;
  const base = path.basename(name, rawExt).replace(/[^a-zA-Z0-9_-]/g, "_").replace(/^_+|_+$/g, "").slice(0, 64);
  return { base: base || "attachment", ext };
}

async function parseMultipartAttachment(request: Request) {
  const formData = await request.formData();
  const file = formData.get("file");
  if (!(file instanceof File)) throw new AttachmentError("Missing file in form data", 400);
  if (file.size === 0) throw new AttachmentError("Empty attachment data", 400);
  const mimeIsVideo = file.type.startsWith("video/");
  const defaultExt = defaultExtFor(file.type);
  const { base, ext } = sanitizeFileName(file.name, defaultExt);
  const isVideo = mimeIsVideo || VIDEO_EXTS.has(ext);
  return { file, size: file.size, isVideo, fileName: `${base}_${Date.now()}${ext}` };
}

function defaultExtFor(mimeType: string): string {
  if (mimeType.startsWith("image/")) return ".png";
  return mimeType.startsWith("video/") ? ".mp4" : "";
}

function decodeBase64Payload(base64: unknown): Buffer {
  if (!base64 || typeof base64 !== "string") throw new AttachmentError("Missing base64 data", 400);
  const rawData = base64.includes(",") ? base64.split(",")[1] ?? "" : base64;
  const buffer = Buffer.from(rawData, "base64");
  if (buffer.length === 0) throw new AttachmentError("Empty attachment data", 400);
  return buffer;
}

async function parseBase64Attachment(request: Request) {
  const body = (await request.json()) as { base64?: string; name?: string; mimeType?: string };
  const buffer = decodeBase64Payload(body?.base64);
  const mimeIsVideo = (body.mimeType || "").startsWith("video/");
  const defaultExt = defaultExtFor(body.mimeType || "");
  const { base, ext } = sanitizeFileName(body.name, defaultExt);
  const isVideo = mimeIsVideo || VIDEO_EXTS.has(ext);
  return { buffer, size: buffer.length, isVideo, fileName: `${base}_${Date.now()}${ext}` };
}

async function parseAttachmentPayload(request: Request, contentType: string) {
  if (contentType.includes("multipart/form-data")) {
    return parseMultipartAttachment(request);
  }
  return parseBase64Attachment(request);
}

export async function GET(request: NextRequest) {
  if (standaloneAuth() && !sessionToken(request.cookies)) {
    return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  }
  const rawPath = request.nextUrl.searchParams.get("path")?.trim().replace(/\\/g, "/") ?? "";
  if (!/^input\/[a-zA-Z0-9._-]+$/.test(rawPath)) {
    return NextResponse.json({ error: "Invalid attachment path" }, { status: 400 });
  }
  const fileName = rawPath.slice("input/".length);
  const ext = path.extname(fileName).toLowerCase();

  const inputDir = path.resolve(findWorkspaceRoot(), "input");
  const filePath = path.resolve(inputDir, fileName);
  if (!filePath.startsWith(`${inputDir}${path.sep}`)) {
    return NextResponse.json({ error: "Invalid attachment path" }, { status: 400 });
  }

  try {
    const buffer = await fs.readFile(filePath);
    const disp = INLINE_SAFE_EXTS.has(ext) ? "inline" : "attachment";
    return new NextResponse(buffer, {
      status: 200,
      headers: {
        "Content-Type": MIME_BY_EXT[ext] ?? "application/octet-stream",
        "Content-Disposition": `${disp}; filename="${fileName}"`,
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return NextResponse.json({ error: "Attachment not found" }, { status: 404 });
  }
}

export async function POST(request: Request) {
  try {
    const contentType = request.headers.get("content-type") || "";
    const parsed = await parseAttachmentPayload(request, contentType);

    const root = findWorkspaceRoot();
    const inputDir = path.resolve(root, "input");
    await fs.mkdir(inputDir, { recursive: true });

    const filePath = path.resolve(inputDir, parsed.fileName);
    if (!filePath.startsWith(`${inputDir}${path.sep}`)) {
      throw new AttachmentError("Invalid attachment path", 400);
    }
    if ("file" in parsed) {
      const nodeStream = Readable.fromWeb(parsed.file.stream() as unknown as Parameters<typeof Readable.fromWeb>[0]);
      await pipeline(nodeStream, createWriteStream(filePath));
    } else {
      await fs.writeFile(filePath, parsed.buffer);
    }
    void pruneInputDirectory(inputDir, Date.now(), parsed.fileName).catch(() => undefined);

    return NextResponse.json({
      ok: true,
      fileName: parsed.fileName,
      relativePath: `input/${parsed.fileName}`,
      fullPath: filePath,
      isVideo: parsed.isVideo,
      size: parsed.size,
    });
  } catch (err: unknown) {
    if (err instanceof AttachmentError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
