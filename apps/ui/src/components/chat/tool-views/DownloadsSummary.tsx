"use client";

import * as React from "react";
import { Download, Eye, FileText, Loader2 } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { ChatMessage } from "@/lib/chat/types";
import { canPreview, extractMessageDownloads, fileTypeLabel, formatBytes, isExpired, type DownloadItem } from "@/lib/chat/downloads";
import { DownloadError, fetchArtifact, previewBlob, saveBlob, type DownloadFailure } from "@/lib/viper/download";

type Messages = ReturnType<typeof useI18n>["t"]["downloads"];

function errorText(t: Messages, reason: DownloadFailure): string {
  if (reason === "login") return t.errorLogin;
  if (reason === "expired") return t.errorExpired;
  if (reason === "missing" || reason === "invalid") return t.errorMissing;
  return t.errorNetwork;
}

const chipButton = "flex items-center gap-1 rounded px-1 py-0.5 outline-none transition hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60";

function DownloadChip({ item }: { readonly item: DownloadItem }) {
  const { t } = useI18n();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const expired = isExpired(item);

  const run = async (preview: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const blob = await fetchArtifact(item.downloadUrl);
      if (preview) previewBlob(blob); else saveBlob(blob, item.name);
    } catch (failure) {
      setError(errorText(t.downloads, failure instanceof DownloadError ? failure.reason : "network"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="flex flex-col gap-0.5">
      <span className="flex items-center gap-1 rounded-md border border-border bg-muted/50 px-1.5 py-0.5 text-[11.5px] text-foreground/90">
        <span className="rounded bg-background px-1 font-mono text-[10px] font-semibold text-muted-foreground">{fileTypeLabel(item.name)}</span>
        <button type="button" disabled={busy} onClick={() => void run(false)} className={chipButton}
          aria-label={t.downloads.download(item.name)} title={item.path}>
          {busy ? <Loader2 className="size-3 animate-spin" aria-hidden /> : <Download className="size-3" aria-hidden />}
          <span className="max-w-[220px] truncate font-medium">{item.name}</span>
        </button>
        <span className="tabular-nums text-[10.5px] text-muted-foreground">
          {formatBytes(item.bytes)}{expired ? ` · ${t.downloads.expired}` : ""}
        </span>
        {canPreview(item) ? (
          <button type="button" disabled={busy} onClick={() => void run(true)} className={chipButton} aria-label={t.downloads.preview(item.name)}>
            <Eye className="size-3" aria-hidden />
          </button>
        ) : null}
      </span>
      {busy ? <span className="sr-only" role="status">{t.downloads.downloading}</span> : null}
      {error ? <span role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">{error}</span> : null}
    </span>
  );
}

/** Files Viper produced in this answer, downloadable with the signed-in session (shown under the bubble). */
export function DownloadsSummary({ message }: { readonly message: ChatMessage }) {
  const { t } = useI18n();
  const items = React.useMemo(() => extractMessageDownloads(message.tools), [message.tools]);
  if (items.length === 0) return null;
  return (
    <div className="flex flex-wrap items-start gap-1.5 pt-1 text-xs" aria-label={t.downloads.title(items.length)}>
      <span className="flex items-center gap-1 py-0.5 font-medium text-muted-foreground">
        <FileText className="size-3.5" aria-hidden />
        {t.downloads.title(items.length)}:
      </span>
      {items.map((item) => <DownloadChip key={item.downloadUrl} item={item} />)}
    </div>
  );
}
