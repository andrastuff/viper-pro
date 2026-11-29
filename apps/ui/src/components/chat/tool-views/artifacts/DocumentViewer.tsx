"use client";

import * as React from "react";
import { Loader2, AlertCircle, FileText, Download } from "lucide-react";
import * as XLSX from "xlsx";
import { SpreadsheetViewer, type SheetData } from "./SpreadsheetViewer";
import { MarkdownRenderer } from "@/components/chat/MarkdownRenderer";
import { fetchArtifact, saveBlob } from "@/lib/viper/download";

interface DocumentViewerProps {
  readonly fileName: string;
  readonly fileUrl: string;
  readonly mimeType?: string;
  readonly onDownload?: () => void;
  readonly zoom?: number;
}

type DocState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "spreadsheet"; sheets: SheetData[] }
  | { status: "docx"; html: string }
  | { status: "text"; text: string; isMarkdown: boolean }
  | { status: "pdf"; url: string }
  | { status: "image"; url: string };

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp", ".ico", ".avif"]);

function parseWorkbookBuffer(arrayBuffer: ArrayBuffer): SheetData[] {
  const wb = XLSX.read(arrayBuffer, { type: "array", cellDates: true });
  return wb.SheetNames.map((sheetName) => {
    const ws = wb.Sheets[sheetName]!;
    const raw = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, blankrows: false }) as (
      | string
      | number
      | boolean
      | null
    )[][];
    const data = raw.slice(0, 3000);
    const colCount = data.reduce((max, r) => Math.max(max, r ? r.length : 0), 0);

    // Extract merge info from !merges
    const merges: Array<{ s: { r: number; c: number }; e: { r: number; c: number } }> =
      (ws["!merges"] as Array<{ s: { r: number; c: number }; e: { r: number; c: number } }> | undefined) ?? [];

    // Extract column widths from !cols (wch = char width)
    const cols: Array<number | undefined> = ((ws["!cols"] as Array<{ wch?: number; wpx?: number } | undefined> | undefined) ?? []).map(
      (col) => {
        if (!col) return undefined;
        if (col.wch) return Math.round(col.wch * 7); // wch in chars → px approx
        if (col.wpx) return col.wpx;
        return undefined;
      },
    );

    // Extract row heights from !rows (hpt = height in points)
    const rows: Array<number | undefined> = ((ws["!rows"] as Array<{ hpt?: number; hpx?: number } | undefined> | undefined) ?? []).map(
      (row) => {
        if (!row) return undefined;
        if (row.hpt) return Math.round(row.hpt * 1.333); // pt → px
        if (row.hpx) return row.hpx;
        return undefined;
      },
    );

    return { name: sheetName, rowCount: raw.length, colCount, data, merges, colWidths: cols, rowHeights: rows };
  });
}

async function obtainFileBlob(fileUrl: string): Promise<Blob> {
  if (fileUrl.startsWith("/files/")) {
    return fetchArtifact(fileUrl);
  }
  const res = await fetch(fileUrl);
  if (!res.ok) throw new Error(`Gagal mengambil file (${res.status})`);
  return res.blob();
}

function DocErrorView({ message, onDownload }: { readonly message: string; readonly onDownload?: () => void }) {
  return (
    <div className="flex h-96 w-full max-w-lg flex-col items-center justify-center gap-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-6 text-center text-foreground">
      <AlertCircle className="size-10 text-destructive" />
      <p className="text-sm font-semibold">Gagal Membuka Pratinjau Dokumen</p>
      <p className="text-xs text-muted-foreground">{message}</p>
      {onDownload ? (
        <button
          type="button"
          onClick={onDownload}
          className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-[var(--brand-viper)] px-3 py-1.5 text-xs font-medium text-white shadow-xs hover:bg-[var(--brand-viper)]/90"
        >
          <Download className="size-3.5" />
          <span>Unduh File</span>
        </button>
      ) : null}
    </div>
  );
}

function DocxView({ fileName, html }: { readonly fileName: string; readonly html: string }) {
  return (
    <div className="size-full overflow-y-auto rounded-xl border border-border/80 bg-card p-8 shadow-xl">
      <div className="mb-4 flex items-center gap-2 border-b border-border/60 pb-3">
        <FileText className="size-5 text-blue-500" />
        <h2 className="text-sm font-semibold text-foreground">{fileName}</h2>
      </div>
      <div className="prose prose-sm dark:prose-invert max-w-none leading-relaxed text-foreground" dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}

function PdfView({ fileName, url, onDownload }: { readonly fileName: string; readonly url: string; readonly onDownload?: () => void }) {
  const viewerUrl = React.useMemo(() => {
    if (!url) return url;
    const base = url.split("#")[0];
    return `${base}#toolbar=0&navpanes=0&scrollbar=1&view=FitH&pagemode=none`;
  }, [url]);

  return (
    <div className="flex size-full min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/80 bg-card shadow-2xl">
      <iframe src={viewerUrl} className="h-full w-full flex-1 border-0" title={fileName}>
        <div className="flex h-96 flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="text-sm font-medium text-foreground">Browser tidak dapat menampilkan PDF secara langsung.</p>
          {onDownload ? (
            <button type="button" onClick={onDownload} className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--brand-viper)] px-3 py-1.5 text-xs font-medium text-white shadow-xs">
              <Download className="size-3.5" />
              <span>Unduh Dokumen PDF</span>
            </button>
          ) : null}
        </div>
      </iframe>
    </div>
  );
}

async function loadSpreadsheetFromBlob(blob: Blob): Promise<DocState> {
  const ab = await blob.arrayBuffer();
  const sheets = parseWorkbookBuffer(ab);
  return { status: "spreadsheet", sheets };
}

async function loadDocxFromBlob(blob: Blob, fileName: string): Promise<DocState> {
  const formData = new FormData();
  formData.append("file", blob, fileName);
  const res = await fetch("/api/document-view", { method: "POST", body: formData });
  if (!res.ok) throw new Error("Gagal mengonversi file DOCX");
  const json = (await res.json()) as { html?: string; message?: string };
  return { status: "docx", html: json.html || "<p>Dokumen kosong.</p>" };
}

async function processFileContent(blob: Blob, fileName: string, ext: string, mimeType?: string): Promise<DocState> {
  if ([".xlsx", ".xls", ".csv", ".tsv"].includes(ext)) {
    return loadSpreadsheetFromBlob(blob);
  }
  if (ext === ".pdf") {
    return { status: "pdf", url: URL.createObjectURL(blob) };
  }
  if (IMAGE_EXTS.has(ext) || mimeType?.startsWith("image/") || blob.type.startsWith("image/")) {
    return { status: "image", url: URL.createObjectURL(blob) };
  }
  if (ext === ".docx") {
    return loadDocxFromBlob(blob, fileName);
  }
  const text = await blob.text();
  return { status: "text", text: text.slice(0, 200_000), isMarkdown: ext === ".md" };
}

function useDocumentLoader(fileUrl: string, fileName: string, mimeType?: string) {
  const [state, setState] = React.useState<DocState>({ status: "loading" });
  const objectUrlRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    async function load() {
      setState({ status: "loading" });
      const ext = fileName.slice(fileName.lastIndexOf(".")).toLowerCase();
      try {
        const blob = await obtainFileBlob(fileUrl);
        if (cancelled) return;
        const res = await processFileContent(blob, fileName, ext, mimeType);
        if ((res.status === "pdf" || res.status === "image") && res.url.startsWith("blob:")) objectUrlRef.current = res.url;
        if (!cancelled) setState(res);
      } catch (err) {
        if (!cancelled) setState({ status: "error", message: err instanceof Error ? err.message : "Gagal memuat pratinjau dokumen." });
      }
    }
    void load();
    return () => {
      cancelled = true;
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
  }, [fileName, fileUrl, mimeType]);

  return state;
}

function DocStateRenderer({
  state,
  fileName,
  onDownload,
  zoom,
}: {
  readonly state: DocState;
  readonly fileName: string;
  readonly onDownload: () => void;
  readonly zoom: number;
}) {
  if (state.status === "loading") {
    return (
      <div className="flex h-96 w-full flex-col items-center justify-center gap-3 text-muted-foreground">
        <Loader2 className="size-8 animate-spin text-[var(--brand-viper)]" />
        <p className="text-xs font-medium">Memuat pratinjau {fileName}...</p>
      </div>
    );
  }
  if (state.status === "error") return <DocErrorView message={state.message} onDownload={onDownload} />;
  if (state.status === "spreadsheet") {
    return (
      <div className="size-full transition-transform duration-150" style={{ transform: zoom !== 1 ? `scale(${zoom})` : undefined, transformOrigin: "top left" }}>
        <SpreadsheetViewer sheets={state.sheets} />
      </div>
    );
  }
  if (state.status === "docx") return <DocxView fileName={fileName} html={state.html} />;
  if (state.status === "pdf") return <PdfView fileName={fileName} url={state.url} onDownload={onDownload} />;
  if (state.status === "image") {
    return (
      <div className="flex size-full min-h-0 flex-1 items-center justify-center overflow-auto rounded-xl border border-border/80 bg-card p-4 shadow-xl">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={state.url}
          alt={fileName}
          className="max-h-full max-w-full rounded-lg object-contain transition-transform duration-150"
          style={{ transform: zoom !== 1 ? `scale(${zoom})` : undefined, transformOrigin: "center center" }}
        />
      </div>
    );
  }
  if (state.status === "text") {
    return (
      <div className="size-full overflow-y-auto rounded-xl border border-border/80 bg-card p-6 shadow-xl">
        {state.isMarkdown ? <MarkdownRenderer content={state.text} /> : <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-foreground">{state.text}</pre>}
      </div>
    );
  }
  return null;
}

export function DocumentViewer({ fileName, fileUrl, mimeType, onDownload, zoom = 1 }: DocumentViewerProps) {
  const state = useDocumentLoader(fileUrl, fileName, mimeType);
  const handleDownload = onDownload ?? (() => {
    void obtainFileBlob(fileUrl).then((blob) => saveBlob(blob, fileName)).catch(() => undefined);
  });
  return <DocStateRenderer state={state} fileName={fileName} onDownload={handleDownload} zoom={zoom} />;
}
