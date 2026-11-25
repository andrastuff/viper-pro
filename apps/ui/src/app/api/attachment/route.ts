import { NextResponse } from "next/server";
import fs from "node:fs/promises";
import path from "node:path";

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
  const ext = path.extname(name) || defaultExt;
  const base = path.basename(name, ext).replace(/[^a-zA-Z0-9_-]/g, "_");
  return { base: base || "attachment", ext };
}

async function parseAttachmentPayload(request: Request, contentType: string) {
  if (contentType.includes("multipart/form-data")) {
    const formData = await request.formData();
    const file = formData.get("file") as File | null;
    if (!file) throw new Error("Missing file in form data");
    const buffer = Buffer.from(await file.arrayBuffer());
    const isVideo = file.type.startsWith("video/");
    const { base, ext } = sanitizeFileName(file.name, isVideo ? ".mp4" : ".png");
    return { buffer, isVideo, fileName: `${base}_${Date.now()}${ext}` };
  }

  const body = (await request.json()) as { base64?: string; name?: string; mimeType?: string };
  if (!body?.base64) throw new Error("Missing base64 data");
  const rawData = body.base64.includes(",") ? body.base64.split(",")[1] ?? "" : body.base64;
  const buffer = Buffer.from(rawData, "base64");
  const isVideo = (body.mimeType || "").startsWith("video/");
  const { base, ext } = sanitizeFileName(body.name, isVideo ? ".mp4" : ".png");
  return { buffer, isVideo, fileName: `${base}_${Date.now()}${ext}` };
}

export async function POST(request: Request) {
  try {
    const contentType = request.headers.get("content-type") || "";
    const { buffer, isVideo, fileName } = await parseAttachmentPayload(request, contentType);

    const root = findWorkspaceRoot();
    const inputDir = path.join(root, "input");
    await fs.mkdir(inputDir, { recursive: true });

    const filePath = path.join(inputDir, fileName);
    await fs.writeFile(filePath, buffer);

    return NextResponse.json({
      ok: true,
      fileName,
      relativePath: `input/${fileName}`,
      fullPath: filePath,
      isVideo,
      size: buffer.length,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
