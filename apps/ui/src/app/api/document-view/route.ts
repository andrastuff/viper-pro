import { NextResponse, type NextRequest } from "next/server";
import fs from "node:fs/promises";
import path from "node:path";
import * as XLSX from "xlsx";
import mammoth from "mammoth";
import { standaloneAuth } from "@/lib/auth/session";
import { sessionToken } from "@/lib/auth/session-cookie";

function findWorkspaceRoot(): string {
  let cur = process.cwd();
  for (let i = 0; i < 4; i++) {
    if (path.basename(cur) === "apps") return path.dirname(cur);
    cur = path.dirname(cur);
  }
  return path.resolve(process.cwd(), "..", "..");
}

function resolveSafePath(workspaceRoot: string, rawPath: string): string | null {
  const normalized = rawPath.trim().replace(/\\/g, "/").replace(/^\/+/, "");
  if (!/^(input|output)\/[a-zA-Z0-9._ -]+$/.test(normalized)) return null;
  const resolved = path.resolve(workspaceRoot, normalized);
  return resolved.startsWith(workspaceRoot) ? resolved : null;
}

export interface SpreadsheetParsedSheet {
  name: string;
  rowCount: number;
  colCount: number;
  data: (string | number | boolean | null)[][];
}

function parseSpreadsheet(buffer: Buffer, fileName: string) {
  const wb = XLSX.read(buffer, { type: "buffer", cellDates: true });
  const sheets: SpreadsheetParsedSheet[] = wb.SheetNames.map((sheetName) => {
    const ws = wb.Sheets[sheetName];
    const raw = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, blankrows: false }) as (
      | string
      | number
      | boolean
      | null
    )[][];
    const data = raw.slice(0, 3000);
    const colCount = data.reduce((max, r) => Math.max(max, r ? r.length : 0), 0);
    return { name: sheetName, rowCount: raw.length, colCount, data };
  });
  return { kind: "spreadsheet" as const, fileName, sheetNames: wb.SheetNames, sheets };
}

async function parseDocx(buffer: Buffer, fileName: string) {
  try {
    const res = await mammoth.convertToHtml({ buffer });
    return { kind: "docx" as const, fileName, html: res.value || "<p>Dokumen kosong.</p>" };
  } catch (err) {
    return { kind: "error" as const, fileName, message: `Gagal membaca DOCX: ${err instanceof Error ? err.message : String(err)}` };
  }
}

async function processBuffer(buffer: Buffer, fileName: string) {
  const ext = path.extname(fileName).toLowerCase();
  if ([".xlsx", ".xls", ".csv", ".tsv"].includes(ext)) {
    return parseSpreadsheet(buffer, fileName);
  }
  if (ext === ".docx") {
    return parseDocx(buffer, fileName);
  }
  if ([".txt", ".md", ".json", ".yaml", ".yml", ".py", ".ts", ".js", ".sql", ".sh"].includes(ext)) {
    return { kind: "text" as const, fileName, text: buffer.toString("utf-8").slice(0, 200_000), isMarkdown: ext === ".md" };
  }
  if (ext === ".pdf") {
    return { kind: "pdf" as const, fileName };
  }
  return { kind: "unsupported" as const, fileName, message: `Format ${ext} tidak didukung.` };
}

export async function GET(request: NextRequest) {
  if (standaloneAuth() && !sessionToken(request.cookies)) {
    return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  }
  const rawPath = request.nextUrl.searchParams.get("path");
  if (!rawPath) return NextResponse.json({ error: "Parameter path wajib diisi." }, { status: 400 });

  const filePath = resolveSafePath(findWorkspaceRoot(), rawPath);
  if (!filePath) return NextResponse.json({ error: "Path tidak valid." }, { status: 400 });

  try {
    const buffer = await fs.readFile(filePath);
    return NextResponse.json(await processBuffer(buffer, path.basename(filePath)));
  } catch (err) {
    return NextResponse.json({ error: `File tidak ditemukan: ${err instanceof Error ? err.message : String(err)}` }, { status: 404 });
  }
}

export async function POST(request: NextRequest) {
  if (standaloneAuth() && !sessionToken(request.cookies)) {
    return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  }
  try {
    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "File tidak ditemukan." }, { status: 400 });
    const buffer = Buffer.from(await file.arrayBuffer());
    return NextResponse.json(await processBuffer(buffer, file.name));
  } catch (err) {
    return NextResponse.json({ error: `Gagal memproses file: ${err instanceof Error ? err.message : String(err)}` }, { status: 500 });
  }
}
