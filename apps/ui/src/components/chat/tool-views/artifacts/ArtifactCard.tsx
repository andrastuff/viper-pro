"use client";

import * as React from "react";
import * as XLSX from "xlsx";
import { Download, Loader2 } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { canPreview, fileTypeLabel, formatBytes, isExpired, type DownloadItem } from "@/lib/chat/downloads";
import { DownloadError, fetchArtifact, saveBlob, type DownloadFailure } from "@/lib/viper/download";
import { openRightPreview } from "@/lib/chat/preview-event";
import { getArtifactCategory, type ArtifactCategoryMeta } from "./types";
import { cn } from "@/lib/utils";

type Messages = ReturnType<typeof useI18n>["t"]["downloads"];

function errorText(t: Messages, reason: DownloadFailure): string {
  if (reason === "login") return t.errorLogin;
  if (reason === "expired") return t.errorExpired;
  if (reason === "missing" || reason === "invalid") return t.errorMissing;
  return t.errorNetwork;
}

const MAX_THUMBNAIL_BYTES = 8 * 1024 * 1024;

function useImageThumbnail(url: string, isImage: boolean, expired: boolean): { readonly blob: Blob; readonly url: string } | null {
  const [thumb, setThumb] = React.useState<{ readonly sourceUrl: string; readonly blob: Blob; readonly url: string } | null>(null);

  React.useEffect(() => {
    if (!isImage || expired) return;
    let active = true;
    let createdUrl: string | null = null;
    fetchArtifact(url)
      .then((blob) => {
        if (active) {
          createdUrl = URL.createObjectURL(blob);
          setThumb({ sourceUrl: url, blob, url: createdUrl });
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [url, isImage, expired]);

  return isImage && !expired && thumb?.sourceUrl === url ? thumb : null;
}

interface SheetMiniPreview {
  readonly blob: Blob;
  readonly sheetName: string;
  readonly sheetCount: number;
  readonly rows: readonly (readonly string[])[];
}

function useSpreadsheetPreview(url: string, isSpreadsheet: boolean, expired: boolean): SheetMiniPreview | null {
  const [preview, setPreview] = React.useState<SheetMiniPreview | null>(null);

  React.useEffect(() => {
    let active = true;
    if (!isSpreadsheet || expired) {
      setPreview(null);
      return;
    }
    fetchArtifact(url)
      .then(async (blob) => {
        if (!active) return;
        const buf = await blob.arrayBuffer();
        const wb = XLSX.read(buf, { type: "array" });
        const firstName = wb.SheetNames[0];
        if (!firstName) return;
        const raw = XLSX.utils.sheet_to_json(wb.Sheets[firstName]!, { header: 1, defval: "", blankrows: false }) as unknown[][];
        const rows = raw.slice(0, 5).map((r) => (r ?? []).slice(0, 4).map((c) => String(c ?? "").slice(0, 28)));
        if (active) setPreview({ blob, sheetName: firstName, sheetCount: wb.SheetNames.length, rows });
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [url, isSpreadsheet, expired]);

  return preview;
}

function CardSpreadsheetThumbnail({ preview, name, onClick }: {
  readonly preview: SheetMiniPreview; readonly name: string; readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={`Lihat ${name}`}
      className="relative flex h-28 w-full flex-col overflow-hidden rounded-lg border border-emerald-500/20 bg-emerald-500/[0.03] p-1.5 text-left cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="mb-1 flex items-center justify-between gap-1 text-[9px] font-semibold text-emerald-700 dark:text-emerald-400">
        <span className="truncate">{preview.sheetName}</span>
        {preview.sheetCount > 1 ? <span className="shrink-0 opacity-75">+{preview.sheetCount - 1} sheet</span> : null}
      </div>
      <div className="min-h-0 flex-1 overflow-hidden rounded border border-border/50 bg-background/80">
        <table className="w-full border-collapse text-[9px] leading-tight">
          <tbody>
            {preview.rows.map((row, ri) => (
              <tr key={ri} className={ri === 0 ? "bg-muted/60 font-semibold text-foreground" : "border-t border-border/40 text-muted-foreground"}>
                {row.map((cell, ci) => (
                  <td key={ci} className="max-w-[70px] truncate border-r border-border/30 px-1 py-0.5 last:border-r-0">
                    {cell || "\u00A0"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </button>
  );
}

function CardThumbnail({ url, name, onClick }: { readonly url: string; readonly name: string; readonly onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="relative flex w-full items-center justify-center overflow-hidden rounded-lg bg-muted/20 cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
      title={`Lihat ${name}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt={name} className="h-28 w-full object-contain transition-transform group-hover:scale-[1.02]" />
    </button>
  );
}

function ImageFooter({ item, busy, expired, expiredText, onDownload }: {
  readonly item: DownloadItem; readonly busy: boolean; readonly expired: boolean; readonly expiredText: string; readonly onDownload: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="mt-1.5 flex items-center justify-between gap-1.5 pt-0.5">
      <div className="min-w-0 flex-1">
        <p className="truncate text-[11px] font-medium text-foreground/90 leading-tight" title={item.name}>
          {item.name}
        </p>
        <p className="mt-0.5 tabular-nums text-[10px] text-muted-foreground">
          {formatBytes(item.bytes)}{expired ? ` · ${expiredText}` : ""}
        </p>
      </div>
      <button
        type="button"
        disabled={busy || expired}
        onClick={onDownload}
        aria-label={t.downloads.download(item.name)}
        title="Unduh"
        className="flex shrink-0 items-center justify-center rounded-md bg-muted/70 p-1.5 text-foreground transition hover:bg-[var(--brand-viper)] hover:text-white disabled:opacity-60"
      >
        {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Download className="size-3.5" aria-hidden />}
      </button>
    </div>
  );
}

function CardHeader({ item, meta, expired, expiredText }: {
  readonly item: DownloadItem; readonly meta: ArtifactCategoryMeta; readonly expired: boolean; readonly expiredText: string;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <div className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg ring-1 ring-border/50", meta.badgeBg, meta.badgeText)}>
        {React.createElement(meta.icon, { className: "size-4.5" })}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className={cn("rounded px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-wider", meta.badgeBg, meta.badgeText)}>
            {fileTypeLabel(item.name)}
          </span>
          <span className="tabular-nums text-[11px] text-muted-foreground">
            {formatBytes(item.bytes)}{expired ? ` · ${expiredText}` : ""}
          </span>
        </div>
        <p className="mt-1 truncate text-xs font-semibold text-foreground/90 leading-tight" title={item.name}>
          {item.name}
        </p>
      </div>
    </div>
  );
}

function CardActions({ item, busy, expired, onDownload }: {
  readonly item: DownloadItem; readonly busy: boolean; readonly expired: boolean; readonly onDownload: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="mt-3 flex items-center gap-1.5 border-t border-border/50 pt-2.5">
      <button
        type="button"
        disabled={busy || expired}
        onClick={onDownload}
        aria-label={t.downloads.download(item.name)}
        className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-muted/70 px-2.5 py-1.5 text-xs font-medium text-foreground transition hover:bg-[var(--brand-viper)] hover:text-white disabled:opacity-60"
      >
        {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Download className="size-3.5" aria-hidden />}
        <span>Unduh</span>
      </button>
    </div>
  );
}

export function ArtifactCard({ item }: { readonly item: DownloadItem }) {
  const { t } = useI18n();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const expired = isExpired(item);
  const meta = getArtifactCategory(item.mime, item.name);
  const isImage = item.mime.startsWith("image/") || /\.(png|jpe?g|webp|svg|gif)$/i.test(item.name);
  const isSpreadsheet = /\.(xlsx?|csv|tsv)$/i.test(item.name) || item.mime.includes("spreadsheet") || item.mime.includes("excel") || item.mime === "text/csv";
  // Thumbnails load on their own when the answer opens: only for images/spreadsheets of a reasonable size.
  const thumb = useImageThumbnail(item.downloadUrl, isImage && item.bytes <= MAX_THUMBNAIL_BYTES, expired);
  const sheetPreview = useSpreadsheetPreview(item.downloadUrl, isSpreadsheet && item.bytes <= MAX_THUMBNAIL_BYTES, expired);
  const hasVisualPreview = Boolean(thumb || sheetPreview);

  const previewable = canPreview(item) && !expired;
  const openPreview = () => openRightPreview({ name: item.name, url: item.downloadUrl, mime: item.mime, bytes: item.bytes });

  const handleDownload = async () => {
    setBusy(true);
    setError(null);
    try {
      const blob = thumb?.blob ?? sheetPreview?.blob ?? (await fetchArtifact(item.downloadUrl));
      saveBlob(blob, item.name);
    } catch (failure) {
      setError(errorText(t.downloads, failure instanceof DownloadError ? failure.reason : "network"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className={cn("group relative flex flex-col justify-between overflow-hidden rounded-xl border bg-card p-2.5 shadow-xs transition-all hover:shadow-md", hasVisualPreview ? "border-border/70" : meta.border)}>
        {thumb ? (
          <>
            <CardThumbnail url={thumb.url} name={item.name} onClick={openPreview} />
            <ImageFooter item={item} busy={busy} expired={expired} expiredText={t.downloads.expired} onDownload={() => void handleDownload()} />
          </>
        ) : sheetPreview ? (
          <>
            <CardSpreadsheetThumbnail preview={sheetPreview} name={item.name} onClick={openPreview} />
            <ImageFooter item={item} busy={busy} expired={expired} expiredText={t.downloads.expired} onDownload={() => void handleDownload()} />
          </>
        ) : (
          <>
            {previewable ? (
              <button type="button" onClick={openPreview} title={isImage || isSpreadsheet ? undefined : t.downloads.preview(item.name)} aria-label={t.downloads.preview(item.name)} className="w-full cursor-pointer rounded-lg text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
                <CardHeader item={item} meta={meta} expired={expired} expiredText={t.downloads.expired} />
              </button>
            ) : (
              <CardHeader item={item} meta={meta} expired={expired} expiredText={t.downloads.expired} />
            )}
            <CardActions item={item} busy={busy} expired={expired} onDownload={() => void handleDownload()} />
          </>
        )}
        {busy ? <span className="sr-only" role="status">{t.downloads.downloading}</span> : null}
        {error ? <span role="alert" className="mt-1.5 text-[11px] text-rose-600 dark:text-rose-400">{error}</span> : null}
      </div>
    </>
  );
}
