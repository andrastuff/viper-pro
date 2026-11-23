"use client";

import * as React from "react";
import { Download, Lock, RotateCcw, Sparkles, X, ZoomIn, ZoomOut } from "lucide-react";
import type { BrowserScreenshotData } from "./types";

interface ModalProps {
  readonly data: BrowserScreenshotData;
  readonly imgSrc: string;
  readonly onClose: () => void;
  readonly onDownload: () => void;
}

function BrowserAddressBar({ url, fullPage }: { readonly url: string; readonly fullPage: boolean }) {
  return (
    <div className="flex flex-1 items-center gap-2 overflow-hidden px-4">
      <div className="flex items-center gap-1.5" aria-hidden="true">
        <span className="size-3 rounded-full bg-rose-500/80" />
        <span className="size-3 rounded-full bg-amber-500/80" />
        <span className="size-3 rounded-full bg-emerald-500/80" />
      </div>
      <div className="flex min-w-0 max-w-xl flex-1 items-center gap-1.5 rounded-lg border border-border bg-muted/60 px-2.5 py-1 text-xs">
        <Lock className="size-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
        <span className="truncate font-mono text-muted-foreground">{url}</span>
      </div>
      {fullPage ? (
        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
          Full Page
        </span>
      ) : null}
    </div>
  );
}

function InspectionToolbar({ zoom, onZoom, onReset, onDownload, onClose }: {
  readonly zoom: number; readonly onZoom: (d: number) => void; readonly onReset: () => void; readonly onDownload: () => void; readonly onClose: () => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <div className="flex items-center rounded-lg border border-border bg-card p-0.5">
        <button type="button" onClick={() => onZoom(-0.25)} aria-label="Perkecil" className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
          <ZoomOut className="size-4" />
        </button>
        <button type="button" onClick={onReset} aria-label="Reset zoom" className="px-2 font-mono text-xs text-muted-foreground hover:text-foreground">
          {Math.round(zoom * 100)}%
        </button>
        <button type="button" onClick={() => onZoom(0.25)} aria-label="Perbesar" className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
          <ZoomIn className="size-4" />
        </button>
        <button type="button" onClick={onReset} aria-label="Reset tampilan" className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
          <RotateCcw className="size-3.5" />
        </button>
      </div>
      <button type="button" onClick={onDownload} className="flex items-center gap-1 rounded-lg bg-[var(--brand-viper)] px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-[var(--brand-viper)]/90">
        <Download className="size-3.5" />
        <span>Unduh PNG</span>
      </button>
      <button type="button" onClick={onClose} aria-label="Tutup inspeksi" className="rounded-lg p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground">
        <X className="size-5" />
      </button>
    </div>
  );
}

function VisionDrawer({ vision }: { readonly vision?: string }) {
  if (!vision) return null;
  return (
    <aside className="w-80 shrink-0 border-l border-border/70 bg-card/60 p-4 overflow-y-auto">
      <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--brand-viper)] mb-2">
        <Sparkles className="size-3.5" />
        <span>Analisis Visual AI</span>
      </div>
      <p className="text-xs leading-relaxed text-foreground/80 whitespace-pre-wrap">{vision}</p>
    </aside>
  );
}

export function BrowserInspectionModal({ data, imgSrc, onClose, onDownload }: ModalProps) {
  const [zoom, setZoom] = React.useState(1);

  React.useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onClose]);

  const handleZoom = (delta: number) => {
    setZoom((prev) => Math.min(3, Math.max(0.5, Number((prev + delta).toFixed(2)))));
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Inspeksi Visual Screenshot"
      className="fixed inset-0 z-50 flex flex-col bg-background/95 backdrop-blur-md animate-in fade-in duration-200"
    >
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-border/70 px-4">
        <BrowserAddressBar url={data.url} fullPage={data.fullPage} />
        <InspectionToolbar zoom={zoom} onZoom={handleZoom} onReset={() => setZoom(1)} onDownload={onDownload} onClose={onClose} />
      </header>

      <div className="relative flex flex-1 overflow-hidden">
        <div className="flex flex-1 items-center justify-center overflow-auto p-4">
          <div className="transition-transform duration-100 ease-out" style={{ transform: `scale(${zoom})` }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={imgSrc} alt={`Screenshot ${data.url}`} className="max-h-[82vh] rounded-lg border border-border shadow-2xl" />
          </div>
        </div>
        <VisionDrawer vision={data.vision} />
      </div>
    </div>
  );
}
