"use client";

import * as React from "react";
import { Loader2, AlertCircle, FileText, Download } from "lucide-react";
import * as XLSX from "xlsx";
import { SpreadsheetViewer, type SheetData } from "./SpreadsheetViewer";
import { ImageEditor } from "./ImageEditor";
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
  | { status: "image"; url: string }
  | { status: "video"; url: string }
  | { status: "audio"; url: string }
  | { status: "binary" };

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp", ".ico", ".avif"]);
const VIDEO_EXTS = new Set([".mp4", ".webm", ".mov", ".m4v", ".ogv"]);
const AUDIO_EXTS = new Set([".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac", ".opus"]);

/** A NUL byte in the first 8 KB means binary data: showing it as text only produces mojibake. */
async function looksBinary(blob: Blob): Promise<boolean> {
  const head = new Uint8Array(await blob.slice(0, 8192).arrayBuffer());
  return head.includes(0);
}

function MediaView({ kind, url, fileName }: { readonly kind: "video" | "audio"; readonly url: string; readonly fileName: string }) {
  return (
    <div className="flex size-full min-h-0 flex-1 items-center justify-center overflow-hidden rounded-xl border border-border/80 bg-black/90 p-4 shadow-xl">
      {kind === "video" ? (
        <video controls playsInline preload="metadata" src={url} title={fileName} className="max-h-full max-w-full rounded-lg">
          <track kind="captions" />
        </video>
      ) : (
        <audio controls preload="metadata" src={url} title={fileName} className="w-full max-w-xl" />
      )}
    </div>
  );
}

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

type UrlKind = "pdf" | "image" | "video" | "audio";
/** Files shown from an object URL, by extension or MIME prefix (checked in this order). */
const URL_KINDS: readonly (readonly [UrlKind, (ext: string) => boolean, string])[] = [
  ["pdf", (ext) => ext === ".pdf", "application/pdf"],
  ["image", (ext) => IMAGE_EXTS.has(ext), "image/"],
  ["video", (ext) => VIDEO_EXTS.has(ext), "video/"],
  ["audio", (ext) => AUDIO_EXTS.has(ext), "audio/"],
];

function urlKind(ext: string, mimes: readonly string[]): UrlKind | undefined {
  const match = URL_KINDS.find(([, byExt, mime]) => byExt(ext) || mimes.some((m) => m.startsWith(mime)));
  return match?.[0];
}

async function processFileContent(blob: Blob, fileName: string, ext: string, mimeType?: string): Promise<DocState> {
  if ([".xlsx", ".xls", ".csv", ".tsv"].includes(ext)) return loadSpreadsheetFromBlob(blob);
  const kind = urlKind(ext, [mimeType ?? "", blob.type].filter(Boolean));
  if (kind) return { status: kind, url: URL.createObjectURL(blob) };
  if (ext === ".docx") return loadDocxFromBlob(blob, fileName);
  if (await looksBinary(blob)) return { status: "binary" };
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
        if ("url" in res && res.url.startsWith("blob:")) objectUrlRef.current = res.url;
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

/** Views for files loaded as a URL or HTML (docx, pdf, image, media) and for binaries without a preview; null for the rest. */
function FileStateView({ state, fileName, onDownload }: { readonly state: DocState; readonly fileName: string; readonly onDownload: () => void }) {
  switch (state.status) {
    case "docx": return <DocxView fileName={fileName} html={state.html} />;
    case "pdf": return <PdfView fileName={fileName} url={state.url} onDownload={onDownload} />;
    case "image":
      return (
        <div className="flex size-full min-h-0 flex-1 flex-col overflow-hidden">
          <ImageEditor src={state.url} fileName={fileName} />
        </div>
      );
    case "video":
    case "audio": return <MediaView kind={state.status} url={state.url} fileName={fileName} />;
    case "binary": return <DocErrorView message="Pratinjau tidak tersedia untuk jenis file ini." onDownload={onDownload} />;
    default: return null;
  }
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
  const fileView = FileStateView({ state, fileName, onDownload });
  if (fileView) return fileView;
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
