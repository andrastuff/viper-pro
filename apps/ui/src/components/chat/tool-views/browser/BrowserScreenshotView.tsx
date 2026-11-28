"use client";

import * as React from "react";
import { Lock, Maximize2, Sparkles } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { ToolActivity } from "@/lib/chat/types";
import { extractScreenshotData, type BrowserScreenshotData } from "./types";
import { BrowserInspectionModal } from "./BrowserInspectionModal";
import { fetchArtifact, saveBlob } from "@/lib/viper/download";

function BrowserChromeHeader({ data, onInspect }: { readonly data: BrowserScreenshotData; readonly onInspect: () => void }) {
  return (
    <div className="flex items-center justify-between border-b border-border/80 bg-muted/50 px-3 py-1.5 text-xs">
      <div className="flex items-center gap-1.5" aria-hidden="true">
        <span className="size-2.5 rounded-full bg-rose-500/80" />
        <span className="size-2.5 rounded-full bg-amber-500/80" />
        <span className="size-2.5 rounded-full bg-emerald-500/80" />
      </div>

      <div className="mx-2 flex min-w-0 max-w-md flex-1 items-center gap-1.5 rounded-md border border-border/60 bg-background/80 px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
        <Lock className="size-2.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
        <span className="truncate">{data.url}</span>
      </div>

      <div className="flex items-center gap-1.5">
        {data.fullPage ? (
          <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
            FullPage
          </span>
        ) : null}
        <button
          type="button"
          onClick={onInspect}
          aria-label="Inspeksi visual screenshot"
          className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-foreground transition hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Maximize2 className="size-3" />
          <span className="hidden sm:inline">Inspeksi</span>
        </button>
      </div>
    </div>
  );
}

function VisionSummary({ vision }: { readonly vision?: string }) {
  const [expanded, setExpanded] = React.useState(false);
  if (!vision) return null;
  return (
    <div className="border-t border-border/60 bg-muted/20 p-2 text-xs">
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center justify-between text-left font-medium text-[var(--brand-viper)]"
      >
        <span className="flex items-center gap-1.5">
          <Sparkles className="size-3" />
          <span>Analisis Visual Halaman</span>
        </span>
        <span className="text-[10px] text-muted-foreground">{expanded ? "Tutup" : "Lihat"}</span>
      </button>
      {expanded ? (
        <p className="mt-1.5 whitespace-pre-wrap text-[11.5px] leading-relaxed text-foreground/85">
          {vision}
        </p>
      ) : null}
    </div>
  );
}

type Preview = { readonly kind: "loading" } | { readonly kind: "ready"; readonly src: string } | { readonly kind: "failed" };

/** One fetch with the user token (works in the embed too, where a plain <img src> has no credentials). */
function useScreenshot(downloadUrl?: string): Preview {
  const [preview, setPreview] = React.useState<{ url?: string; value: Preview }>({ value: { kind: "loading" } });
  React.useEffect(() => {
    if (!downloadUrl) return;
    let objectUrl: string | null = null;
    let active = true;
    fetchArtifact(downloadUrl)
      .then((blob) => { if (!active) return; objectUrl = URL.createObjectURL(blob); setPreview({ url: downloadUrl, value: { kind: "ready", src: objectUrl } }); })
      .catch(() => { if (active) setPreview({ url: downloadUrl, value: { kind: "failed" } }); });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [downloadUrl]);
  return preview.url === downloadUrl ? preview.value : { kind: "loading" };
}

/**
 * Before: one "Preparing screenshot..." for every case, so a running, failed or unviewable screenshot waited forever.
 */
function placeholder(tool: ToolActivity, data: BrowserScreenshotData, preview: Preview, isEn = false): string | null {
  if (tool.status === "running") return isEn ? "Capturing screenshot..." : "Mengambil screenshot...";
  if (tool.status === "failed") return isEn ? "Failed to capture screenshot." : "Screenshot gagal diambil.";
  if (!data.downloadUrl) return data.downloadError ? (isEn ? "Screenshot captured, but cannot be displayed here." : "Screenshot diambil, tetapi tidak bisa ditampilkan di sini.") : (isEn ? "Screenshot preview unavailable." : "Pratinjau screenshot tidak tersedia.");
  if (preview.kind === "failed") return isEn ? "Screenshot image could not be loaded." : "Gambar screenshot tidak bisa dimuat.";
  return preview.kind === "loading" ? (isEn ? "Loading screenshot..." : "Memuat screenshot...") : null;
}

function PreviewCanvas({ src, message, url, onInspect }: { readonly src: string | null; readonly message: string | null; readonly url: string; readonly onInspect: () => void }) {
  if (!src || message) {
    return (
      <div className="flex h-36 items-center justify-center bg-muted/20 px-4 text-center text-xs text-muted-foreground">
        <span>{message ?? "Memuat screenshot..."}</span>
      </div>
    );
  }
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onInspect}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") onInspect(); }}
      className="group relative flex max-h-72 cursor-zoom-in items-center justify-center overflow-hidden bg-black/5"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={`Screenshot ${url}`} className="w-full object-cover object-top transition-transform group-hover:scale-[1.02]" />
      <div className="absolute inset-0 flex items-center justify-center bg-black/20 opacity-0 transition-opacity group-hover:opacity-100">
        <span className="flex items-center gap-1.5 rounded-lg bg-black/70 px-3 py-1.5 text-xs font-medium text-white shadow-lg backdrop-blur-xs">
          <Maximize2 className="size-3.5" />
          <span>Klik untuk Inspeksi Visual</span>
        </span>
      </div>
    </div>
  );
}

export function BrowserScreenshotView({ tool }: { readonly tool: ToolActivity }) {
  const { locale } = useI18n();
  const isEn = locale === "en";
  const data = extractScreenshotData(tool);
  const [inspecting, setInspecting] = React.useState(false);
  const preview = useScreenshot(data?.downloadUrl);

  if (!data) return null;
  const fileName = data.path.split("/").pop() || "screenshot.png";
  const effectiveSrc = preview.kind === "ready" ? preview.src : null;
  const message = placeholder(tool, data, preview, isEn);

  const downloadImage = async () => {
    if (data.downloadUrl) {
      const blob = await fetchArtifact(data.downloadUrl).catch(() => null);
      if (blob) saveBlob(blob, fileName);
    }
  };

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card shadow-xs">
      <BrowserChromeHeader data={data} onInspect={() => setInspecting(true)} />
      <PreviewCanvas src={effectiveSrc} message={message} url={data.url} onInspect={() => setInspecting(true)} />
      <VisionSummary vision={data.vision} />
      {inspecting && effectiveSrc ? (
        <BrowserInspectionModal data={data} imgSrc={effectiveSrc} onClose={() => setInspecting(false)} onDownload={() => void downloadImage()} />
      ) : null}
    </div>
  );
}
