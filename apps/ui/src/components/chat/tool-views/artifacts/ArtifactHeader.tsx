"use client";

import * as React from "react";
import { Download, ChevronDown, Maximize2, X, ZoomIn, ZoomOut, RotateCcw } from "lucide-react";
import { Segmented } from "@/components/ui/panel-dialog";
import type { ActivePreviewDoc } from "@/lib/chat/preview-event";
import { fileTypeLabel } from "@/lib/chat/downloads";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";

export type PanelMode = "preview" | "artifacts" | "editor" | "diagnostics" | "graph" | "git";

interface ArtifactHeaderProps {
  readonly count: number;
  readonly hasCodeGraph?: boolean;
  readonly mode: PanelMode;
  readonly onMode: (m: PanelMode) => void;
  readonly onClose: () => void;
  readonly activeDoc: ActivePreviewDoc | null;
  readonly onDownloadDoc?: () => void;
  readonly onExpandModal?: () => void;
  readonly zoom?: number;
  readonly onZoomChange?: (newZoom: number) => void;
}

const ICON_BTN = "flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";

function getDotColor(name: string): string {
  if (/\.(xlsx?|csv|tsv)$/i.test(name)) return "bg-emerald-500";
  if (/\.pdf$/i.test(name)) return "bg-rose-500";
  if (/\.docx?$/i.test(name)) return "bg-blue-500";
  return "bg-violet-500";
}

function ZoomControls({ zoom, onChange }: { readonly zoom: number; readonly onChange: (z: number) => void }) {
  return (
    <div className="mb-1 flex items-center justify-between border-b border-border/60 px-1 pb-1">
      <button type="button" onClick={() => onChange(Math.max(0.5, zoom - 0.15))} className="rounded p-1 hover:bg-accent" title="Perkecil">
        <ZoomOut className="size-3 text-muted-foreground" />
      </button>
      <button type="button" onClick={() => onChange(1)} className="rounded p-1 hover:bg-accent" title="Reset zoom">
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
  return (
    <div className="relative shrink-0">
      <button type="button" onClick={() => setOpen(!open)}
        className="flex h-7 items-center gap-1 rounded-lg border border-border/80 bg-background px-2 text-[11px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground">
        <span className="font-mono tabular-nums">{Math.round(zoom * 100)}%</span>
        <ChevronDown className="size-3 text-muted-foreground/70" />
      </button>
      {open ? (
        <div className="absolute right-0 top-8 z-30 flex flex-col rounded-lg border border-border bg-popover p-1 shadow-lg">
          <ZoomControls zoom={zoom} onChange={onChange} />
          {[0.5, 0.75, 1, 1.25, 1.5, 2].map((opt) => (
            <button key={opt} type="button" onClick={() => { onChange(opt); setOpen(false); }}
              className={cn("rounded px-2.5 py-1 text-left font-mono text-[11px] hover:bg-accent",
                Math.round(zoom * 100) === Math.round(opt * 100) ? "font-semibold text-[var(--brand-viper)]" : "text-foreground")}>
              {Math.round(opt * 100)}%
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function DocPill({ name }: { readonly name: string }) {
  return (
    <div className="flex min-w-0 items-center gap-1.5 rounded-full border border-border/70 bg-background/80 px-2.5 py-0.5">
      <span className={cn("size-2 shrink-0 rounded-full", getDotColor(name))} />
      <span className="truncate text-xs font-medium text-foreground" title={name}>{name}</span>
    </div>
  );
}

function DocActions({ activeDoc, zoom, onZoomChange, onDownloadDoc, onExpandModal }: Pick<ArtifactHeaderProps, "zoom" | "onZoomChange" | "onDownloadDoc" | "onExpandModal"> & { readonly activeDoc: ActivePreviewDoc }) {
  return (
    <>
      {onZoomChange ? <ZoomPicker zoom={zoom ?? 1} onChange={onZoomChange} /> : null}
      {onDownloadDoc ? (
        <button type="button" onClick={onDownloadDoc} title={`Unduh ${activeDoc.name}`}
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-background px-2 text-xs font-medium text-foreground transition-colors hover:bg-accent hover:text-[var(--brand-viper)]">
          <Download className="size-3.5 text-muted-foreground" />
          <span className="hidden xl:inline">Unduh {fileTypeLabel(activeDoc.name)}</span>
        </button>
      ) : null}
      {onExpandModal ? (
        <button type="button" onClick={onExpandModal} title="Layar penuh" className={ICON_BTN}><Maximize2 className="size-3.5" /></button>
      ) : null}
    </>
  );
}

/** One compact header row: view tabs, the open file, zoom, download, fullscreen and close. */
export function ArtifactHeader(props: ArtifactHeaderProps) {
  const { count, mode, onMode, onClose, activeDoc, hasCodeGraph } = props;
  const { t, locale } = useI18n();
  const isEn = locale === "en";
  const options = [
    ...(activeDoc ? [{ id: "preview" as const, label: isEn ? "Preview" : "Pratinjau" }] : []),
    { id: "editor" as const, label: "Editor" },
    { id: "diagnostics" as const, label: isEn ? "Diagnostics" : "Diagnostik" },
    { id: "graph" as const, label: hasCodeGraph
      ? <>Graph <span aria-hidden className="inline-block size-1.5 rounded-full bg-[var(--brand-viper)]" /></> : "Graph" },
    { id: "git" as const, label: "Git" },
    { id: "artifacts" as const, label: <>{t.artifacts.heading} <span className="tabular-nums text-muted-foreground">{count}</span></> },
  ];
  const showDoc = mode === "preview" && activeDoc;
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border/70 bg-card/60 px-3 backdrop-blur-md">
      <Segmented value={mode} onChange={onMode} options={options} />
      <div className="flex min-w-0 flex-1 items-center">{showDoc ? <DocPill name={activeDoc.name} /> : null}</div>
      {showDoc ? <DocActions activeDoc={activeDoc} zoom={props.zoom} onZoomChange={props.onZoomChange} onDownloadDoc={props.onDownloadDoc} onExpandModal={props.onExpandModal} /> : null}
      <button type="button" onClick={onClose} aria-label="Tutup panel" className={ICON_BTN}><X className="size-4" /></button>
    </header>
  );
}
