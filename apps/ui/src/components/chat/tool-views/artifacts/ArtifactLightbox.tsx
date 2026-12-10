"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { Download, ExternalLink, RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";
import { formatBytes, fileTypeLabel, isMarkdownFile, isTextPreviewFile, type DownloadItem } from "@/lib/chat/downloads";
import { MarkdownArtifactView } from "./MarkdownArtifactView";
import { TextArtifactView } from "./TextArtifactView";
import { getArtifactCategory } from "./types";
import { cn } from "@/lib/utils";

interface LightboxProps {
  readonly item: DownloadItem;
  readonly blobUrl: string;
  readonly onClose: () => void;
  readonly onDownload: () => void;
}

interface HeaderProps {
  readonly item: DownloadItem;
  readonly blobUrl: string;
  readonly isImage: boolean;
  readonly zoom: number;
  readonly onZoom: (delta: number) => void;
  readonly onReset: () => void;
  readonly onClose: () => void;
  readonly onDownload: () => void;
}

function ZoomControls({ zoom, onZoom, onReset }: {
  readonly zoom: number; readonly onZoom: (d: number) => void; readonly onReset: () => void;
}) {
  return (
    <div className="flex items-center rounded-lg border border-border bg-card p-0.5">
      <button type="button" onClick={() => onZoom(-0.2)} aria-label="Perkecil" className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
        <ZoomOut className="size-4" />
      </button>
      <button type="button" onClick={onReset} aria-label="Reset zoom" className="px-2 font-mono text-xs text-muted-foreground hover:text-foreground">
        {Math.round(zoom * 100)}%
      </button>
      <button type="button" onClick={() => onZoom(0.2)} aria-label="Perbesar" className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
        <ZoomIn className="size-4" />
      </button>
      <button type="button" onClick={onReset} aria-label="Reset" className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
        <RotateCcw className="size-3.5" />
      </button>
    </div>
  );
}

function LightboxHeader({ item, blobUrl, isImage, zoom, onZoom, onReset, onClose, onDownload }: HeaderProps) {
  const meta = getArtifactCategory(item.mime, item.name);
  return (
    <header className="flex h-14 shrink-0 items-center justify-between border-b border-border/70 px-4">
      <div className="flex items-center gap-2 min-w-0">
        <span className={cn("rounded-md px-2 py-0.5 font-mono text-xs font-semibold", meta.badgeBg, meta.badgeText)}>
          {fileTypeLabel(item.name)}
        </span>
        <span className="truncate text-sm font-medium text-foreground">{item.name}</span>
        {item.bytes > 0 ? <span className="text-xs text-muted-foreground tabular-nums">({formatBytes(item.bytes)})</span> : null}
      </div>
      <div className="flex items-center gap-2">
        {isImage ? <ZoomControls zoom={zoom} onZoom={onZoom} onReset={onReset} /> : null}
        <a href={blobUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-accent">
          <ExternalLink className="size-3.5" />
          <span>Buka Tab Baru</span>
        </a>
        <button type="button" onClick={onDownload} className="flex items-center gap-1 rounded-lg bg-[var(--brand-viper)] px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-[var(--brand-viper)]/90">
          <Download className="size-3.5" />
          <span>Unduh</span>
        </button>
        <button type="button" onClick={onClose} aria-label="Tutup preview" className="rounded-lg p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground">
          <X className="size-5" />
        </button>
      </div>
    </header>
  );
}

function LightboxContent({ item, blobUrl, isImage, isVideo, isMarkdown, zoom }: {
  readonly item: DownloadItem; readonly blobUrl: string; readonly isImage: boolean; readonly isVideo: boolean; readonly isMarkdown: boolean; readonly zoom: number;
}) {
  if (isImage) {
    return (
      <div className="flex items-center justify-center transition-transform duration-100 ease-out" style={{ transform: `scale(${zoom})` }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={blobUrl} alt={item.name} className="max-h-[80vh] max-w-[90vw] rounded-lg object-contain shadow-2xl ring-1 ring-border" />
      </div>
    );
  }
  if (isVideo) {
    return <video controls autoPlay src={blobUrl} className="max-h-[82vh] max-w-[90vw] rounded-xl border border-border bg-black shadow-2xl" />;
  }
  if (isMarkdown) return <MarkdownArtifactView blobUrl={blobUrl} name={item.name} />;
  if (isTextPreviewFile(item.mime, item.name)) return <TextArtifactView blobUrl={blobUrl} name={item.name} />;
  return <iframe src={blobUrl} title={item.name} className="size-full max-h-[82vh] max-w-5xl rounded-xl border border-border bg-card shadow-2xl" />;
}

function LightboxBody({ item, blobUrl, isImage, isVideo, isMarkdown, zoom, onClose }: {
  readonly item: DownloadItem; readonly blobUrl: string; readonly isImage: boolean; readonly isVideo: boolean; readonly isMarkdown: boolean; readonly zoom: number; readonly onClose: () => void;
}) {
  return (
    <div onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className="relative flex flex-1 items-center justify-center overflow-auto p-4">
      <LightboxContent item={item} blobUrl={blobUrl} isImage={isImage} isVideo={isVideo} isMarkdown={isMarkdown} zoom={zoom} />
    </div>
  );
}

export function ArtifactLightbox({ item, blobUrl, onClose, onDownload }: LightboxProps) {
  const [zoom, setZoom] = React.useState(1);
  const isImage = item.mime.startsWith("image/") || /\.(png|jpe?g|webp|svg|gif)$/i.test(item.name);
  const isVideo = item.mime.startsWith("video/") || /\.(mp4|mov|webm|mkv|avi)$/i.test(item.name);
  const isMarkdown = !isImage && !isVideo && isMarkdownFile(item.mime, item.name);

  React.useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onClose]);

  const adjustZoom = (delta: number) => {
    setZoom((prev) => Math.min(3, Math.max(0.5, Number((prev + delta).toFixed(1)))));
  };

  const modal = (
    <div role="dialog" aria-modal="true" aria-label={`Preview ${item.name}`} className="fixed inset-0 z-50 flex flex-col bg-background/90 backdrop-blur-md animate-in fade-in duration-200">
      <LightboxHeader item={item} blobUrl={blobUrl} isImage={isImage} zoom={zoom} onZoom={adjustZoom} onReset={() => setZoom(1)} onClose={onClose} onDownload={onDownload} />
      <LightboxBody item={item} blobUrl={blobUrl} isImage={isImage} isVideo={isVideo} isMarkdown={isMarkdown} zoom={zoom} onClose={onClose} />
    </div>
  );
  return typeof document !== "undefined" ? createPortal(modal, document.body) : modal;
}

export interface BlobPreviewState {
  readonly blob: Blob;
  readonly url: string;
}

/** Manages an object URL lifecycle for opening fetched Blobs inside ArtifactLightbox. */
export function useBlobPreview() {
  const [preview, setPreview] = React.useState<{ readonly blob: Blob; readonly url: string; readonly owned: boolean } | null>(null);
  const ownedUrlRef = React.useRef<string | null>(null);

  const revokeOwned = React.useCallback(() => {
    if (ownedUrlRef.current) {
      URL.revokeObjectURL(ownedUrlRef.current);
      ownedUrlRef.current = null;
    }
  }, []);

  React.useEffect(() => revokeOwned, [revokeOwned]);

  const openBlob = React.useCallback((blob: Blob, existingUrl?: string) => {
    revokeOwned();
    const url = existingUrl ?? URL.createObjectURL(blob);
    const owned = !existingUrl;
    if (owned) ownedUrlRef.current = url;
    setPreview({ blob, url, owned });
  }, [revokeOwned]);

  const close = React.useCallback(() => {
    revokeOwned();
    setPreview(null);
  }, [revokeOwned]);

  return { preview: preview ? { blob: preview.blob, url: preview.url } : null, openBlob, close };
}
