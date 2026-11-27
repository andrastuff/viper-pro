"use client";

import * as React from "react";
import { Download, ChevronDown, Maximize2, X, ZoomIn, ZoomOut, RotateCcw } from "lucide-react";
import { Segmented } from "@/components/ui/panel-dialog";
import type { ActivePreviewDoc } from "@/lib/chat/preview-event";
import { fileTypeLabel } from "@/lib/chat/downloads";
import { cn } from "@/lib/utils";

export type PanelMode = "preview" | "artifacts" | "graph";

interface ArtifactHeaderProps {
  readonly count: number;
  readonly mode: PanelMode;
  readonly onMode: (m: PanelMode) => void;
  readonly onClose: () => void;
  readonly activeDoc: ActivePreviewDoc | null;
  readonly onDownloadDoc?: () => void;
  readonly onExpandModal?: () => void;
  readonly zoom?: number;
  readonly onZoomChange?: (newZoom: number) => void;
  readonly projectName?: string;
}

function getDotColor(name: string): string {
  if (/\.(xlsx?|csv|tsv)$/i.test(name)) return "bg-emerald-500 shadow-emerald-500/50";
  if (/\.pdf$/i.test(name)) return "bg-rose-500 shadow-rose-500/50";
  if (/\.docx?$/i.test(name)) return "bg-blue-500 shadow-blue-500/50";
  return "bg-violet-500 shadow-violet-500/50";
}

function ZoomControls({ zoom, onChange }: { readonly zoom: number; readonly onChange: (z: number) => void }) {
  return (
    <div className="mb-1 flex items-center justify-between border-b border-border/60 pb-1 px-1">
      <button type="button" onClick={() => onChange(Math.max(0.5, zoom - 0.15))} className="rounded p-1 hover:bg-accent" title="Perkecil">
        <ZoomOut className="size-3 text-muted-foreground" />
      </button>
      <button type="button" onClick={() => onChange(1)} className="rounded p-1 hover:bg-accent" title="Reset Zoom">
        <RotateCcw className="size-3 text-muted-foreground" />
      </button>
      <button type="button" onClick={() => onChange(Math.min(2.5, zoom + 0.15))} className="rounded p-1 hover:bg-accent" title="Perbesar">
        <ZoomIn className="size-3 text-muted-foreground" />
      </button>
    </div>
  );
}

function ZoomPicker({ zoom, onChange }: { readonly zoom: number; readonly onChange: (z: number) => void }) {
  const [open, setOpen] = React.useState(false);
  const options = [0.5, 0.75, 1, 1.25, 1.5, 2];

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex h-7 items-center gap-1 rounded-md border border-border/80 bg-background px-2 text-[11px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        <span className="tabular-nums font-mono">{Math.round(zoom * 100)}%</span>
        <ChevronDown className="size-3 text-muted-foreground/70" />
      </button>

      {open ? (
        <div className="absolute right-0 top-8 z-30 flex flex-col rounded-lg border border-border bg-popover p-1 shadow-lg">
          <ZoomControls zoom={zoom} onChange={onChange} />
          {options.map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => { onChange(opt); setOpen(false); }}
              className={cn("rounded px-2.5 py-1 text-left font-mono text-[11px] hover:bg-accent", Math.round(zoom * 100) === Math.round(opt * 100) ? "font-semibold text-[var(--brand-viper)]" : "text-foreground")}
            >
              {Math.round(opt * 100)}%
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function HeaderBreadcrumbBar({
  activeDoc,
  projectName,
  zoom,
  onZoomChange,
  onDownloadDoc,
}: {
  readonly activeDoc: ActivePreviewDoc;
  readonly projectName: string;
  readonly zoom: number;
  readonly onZoomChange?: (z: number) => void;
  readonly onDownloadDoc?: () => void;
}) {
  return (
    <div className="flex h-11 shrink-0 items-center justify-between gap-2 px-3 bg-muted/20">
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/80">{projectName}</span>
        <span className="text-muted-foreground/40">/</span>
        <div className="flex min-w-0 items-center gap-1.5 rounded-full border border-border/70 bg-background/80 px-2.5 py-0.5 shadow-2xs">
          <span className={cn("size-2 shrink-0 rounded-full shadow-xs", getDotColor(activeDoc.name))} />
          <span className="truncate text-xs font-medium text-foreground max-w-44 md:max-w-64" title={activeDoc.name}>{activeDoc.name}</span>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {onZoomChange ? <ZoomPicker zoom={zoom} onChange={onZoomChange} /> : null}
        {onDownloadDoc ? (
          <button
            type="button"
            onClick={onDownloadDoc}
            className="flex h-7 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent hover:text-[var(--brand-viper)]"
            title={`Unduh berkas ${activeDoc.name}`}
          >
            <Download className="size-3 text-muted-foreground" />
            <span>Unduh {fileTypeLabel(activeDoc.name)}</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function ArtifactHeader({
  count,
  mode,
  onMode,
  onClose,
  activeDoc,
  onDownloadDoc,
  onExpandModal,
  zoom = 1,
  onZoomChange,
  projectName = "WORKSPACE",
}: ArtifactHeaderProps) {
  const options = [
    ...(activeDoc ? [{ id: "preview" as const, label: "Pratinjau" }] : []),
    { id: "artifacts" as const, label: <>Perubahan <span className="tabular-nums text-muted-foreground">{count}</span></> },
    { id: "graph" as const, label: "Graph" },
  ];

  return (
    <header className="flex flex-col border-b border-border/70 bg-card/60 backdrop-blur-md">
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border/40 px-3">
        <Segmented value={mode} onChange={onMode} options={options} />
        <div className="flex items-center gap-1">
          {onExpandModal && activeDoc ? (
            <button type="button" onClick={onExpandModal} title="Buka Layar Penuh" className="flex size-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground">
              <Maximize2 className="size-3.5" />
            </button>
          ) : null}
          <button type="button" onClick={onClose} aria-label="Tutup panel" className="flex size-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground">
            <X className="size-4" />
          </button>
        </div>
      </div>
      {mode === "preview" && activeDoc ? (
        <HeaderBreadcrumbBar activeDoc={activeDoc} projectName={projectName} zoom={zoom} onZoomChange={onZoomChange} onDownloadDoc={onDownloadDoc} />
      ) : null}
    </header>
  );
}
