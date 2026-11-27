"use client";

import * as React from "react";
import { BarChart2, Clock, Download, Eye, FileCode2, FileSpreadsheet, FileText, Image as ImageIcon, Loader2, PlayCircle } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { useChat } from "@/lib/chat/use-chat";
import { extractConversationArtifacts, type ArtifactDownloadDetails, type ArtifactItem, type ArtifactKind } from "@/lib/chat/artifacts";
import { canPreview } from "@/lib/chat/downloads";
import { fetchArtifact, saveBlob } from "@/lib/viper/download";
import { ArtifactLightbox, useBlobPreview } from "./tool-views/artifacts/ArtifactLightbox";
import { DocumentViewer } from "./tool-views/artifacts/DocumentViewer";
import { ArtifactHeader, type PanelMode } from "./tool-views/artifacts/ArtifactHeader";
import { CodeGraphPanel } from "./CodeGraphPanel";
import { GitChanges } from "./GitChanges";
import { openRightPreview, type ActivePreviewDoc } from "@/lib/chat/preview-event";
import { cn } from "@/lib/utils";

type FilterTab = "all" | ArtifactKind;

function useActivePreviewDoc() {
  const [activeDoc, setActiveDoc] = React.useState<ActivePreviewDoc | null>(null);
  const [mode, setMode] = React.useState<PanelMode>("artifacts");
  const [zoom, setZoom] = React.useState(1);

  React.useEffect(() => {
    const handle = (e: Event) => {
      const custom = e as CustomEvent<ActivePreviewDoc>;
      if (custom.detail) {
        setActiveDoc(custom.detail);
        setMode("preview");
        setZoom(1);
      }
    };
    window.addEventListener("viper:open-preview", handle);
    return () => window.removeEventListener("viper:open-preview", handle);
  }, []);

  return { activeDoc, mode, setMode, zoom, setZoom };
}

function PanelBody({
  mode,
  activeDoc,
  zoom,
  filter,
  onSelectFilter,
  filtered,
}: {
  readonly mode: PanelMode;
  readonly activeDoc: ActivePreviewDoc | null;
  readonly zoom: number;
  readonly filter: FilterTab;
  readonly onSelectFilter: (tab: FilterTab) => void;
  readonly filtered: readonly ArtifactItem[];
}) {
  if (mode === "preview" && activeDoc) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background p-2.5">
        <DocumentViewer fileName={activeDoc.name} fileUrl={activeDoc.url} mimeType={activeDoc.mime} zoom={zoom} />
      </div>
    );
  }
  if (mode === "graph") return <CodeGraphPanel />;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <GitChanges />
      <FilterBar filter={filter} onSelect={onSelectFilter} />
      <ItemList items={filtered} />
    </div>
  );
}

export function ArtifactPanel({ open, onClose }: { readonly open: boolean; readonly onClose: () => void }) {
  const { state } = useChat();
  const { t } = useI18n();
  const { activeDoc, mode, setMode, zoom, setZoom } = useActivePreviewDoc();
  const [filter, setFilter] = React.useState<FilterTab>("all");
  const [lightboxOpen, setLightboxOpen] = React.useState(false);

  const artifacts = React.useMemo(() => extractConversationArtifacts(state.messages), [state.messages]);
  const filtered = React.useMemo(() => {
    if (filter === "all") return artifacts;
    if (filter === "file") return artifacts.filter((a) => a.kind === "file" || a.kind === "image");
    return artifacts.filter((a) => a.kind === filter);
  }, [artifacts, filter]);

  const handleDownloadActive = () => {
    if (!activeDoc) return;
    if (activeDoc.url.startsWith("/files/")) {
      void fetchArtifact(activeDoc.url).then((blob) => saveBlob(blob, activeDoc.name)).catch(() => undefined);
    } else {
      void fetch(activeDoc.url).then((r) => r.blob()).then((b) => saveBlob(b, activeDoc.name)).catch(() => undefined);
    }
  };

  if (!open) return null;

  return (
    <>
      <aside
        aria-label={t.artifacts.title(artifacts.length)}
        className={cn(
          "flex shrink-0 flex-col border-l border-border/70 bg-popover text-foreground transition-all duration-200",
          mode === "preview" ? "w-full md:w-[50vw] xl:w-[58vw] max-w-[1020px]" : "w-full md:w-[420px]",
        )}
      >
        <ArtifactHeader
          count={artifacts.length}
          mode={mode}
          onMode={setMode}
          onClose={onClose}
          activeDoc={activeDoc}
          zoom={zoom}
          onZoomChange={setZoom}
          onDownloadDoc={activeDoc ? handleDownloadActive : undefined}
          onExpandModal={activeDoc ? () => setLightboxOpen(true) : undefined}
        />
        <PanelBody mode={mode} activeDoc={activeDoc} zoom={zoom} filter={filter} onSelectFilter={setFilter} filtered={filtered} />
      </aside>

      {lightboxOpen && activeDoc ? (
        <ArtifactLightbox
          item={{ toolId: "panel", name: activeDoc.name, path: activeDoc.name, mime: activeDoc.mime || "", bytes: activeDoc.bytes || 0, downloadUrl: activeDoc.url }}
          blobUrl={activeDoc.url}
          onClose={() => setLightboxOpen(false)}
          onDownload={handleDownloadActive}
        />
      ) : null}
    </>
  );
}

function FilterBar({ filter, onSelect }: { readonly filter: FilterTab; readonly onSelect: (tab: FilterTab) => void }) {
  const { t } = useI18n();
  const tabs: readonly { readonly id: FilterTab; readonly label: string }[] = [
    { id: "all", label: t.artifacts.all },
    { id: "file", label: t.artifacts.files },
    { id: "chart", label: t.artifacts.charts },
    { id: "job", label: t.artifacts.jobs },
  ];
  return (
    <div className="flex shrink-0 items-center gap-1 px-4 pb-1 pt-3">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          onClick={() => onSelect(tab.id)}
          aria-pressed={filter === tab.id}
          className={cn(
            "rounded-full px-3 py-1 text-[12.5px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
            filter === tab.id ? "bg-foreground text-background" : "text-muted-foreground hover:bg-accent hover:text-foreground",
          )}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

function ItemList({ items }: { readonly items: readonly ArtifactItem[] }) {
  const { t } = useI18n();
  if (items.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-8 pb-10 text-center">
        <span aria-hidden className="flex size-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
          <FileText className="size-5" />
        </span>
        <p className="text-[13px] text-muted-foreground">{t.artifacts.empty}</p>
      </div>
    );
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-2">
      <ul className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/80 bg-card">
        {items.map((item) => <ArtifactRow key={item.id} item={item} />)}
      </ul>
    </div>
  );
}

function DownloadAction({ dl, title }: { readonly dl: ArtifactDownloadDetails; readonly title: string }) {
  const [busy, setBusy] = React.useState(false);
  const { preview, close } = useBlobPreview();
  const downloadItem = React.useMemo(
    () => ({ mime: dl.mime, downloadUrl: dl.downloadUrl, bytes: dl.bytes, name: title, path: dl.path, toolId: "" }),
    [dl.mime, dl.downloadUrl, dl.bytes, dl.path, title],
  );
  const isPreviewable = canPreview(downloadItem);

  const handleAction = async (e: React.MouseEvent, wantPreview: boolean) => {
    e.stopPropagation();
    if (wantPreview) {
      openRightPreview({ name: title, url: dl.downloadUrl, mime: dl.mime, bytes: dl.bytes });
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      const blob = await fetchArtifact(dl.downloadUrl);
      saveBlob(blob, title);
    } catch {
      // fallback
    } finally {
      setBusy(false);
    }
  };

  if (busy) return <Loader2 className="size-3.5 animate-spin text-muted-foreground" />;
  const button = "flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <>
      {isPreviewable ? (
        <button type="button" onClick={(e) => void handleAction(e, true)} title="Lihat pratinjau di panel kanan" className={button}>
          <Eye className="size-3.5" />
        </button>
      ) : (
        <button type="button" onClick={(e) => void handleAction(e, false)} title="Unduh file" className={button}>
          <Download className="size-3.5" />
        </button>
      )}
      {preview ? (
        <ArtifactLightbox item={downloadItem} blobUrl={preview.url} onClose={close} onDownload={() => saveBlob(preview.blob, title)} />
      ) : null}
    </>
  );
}

function ArtifactRow({ item }: { readonly item: ArtifactItem }) {
  const navigateTo = () => {
    if (item.downloadDetails && canPreview({ name: item.title, mime: item.downloadDetails.mime, downloadUrl: item.downloadDetails.downloadUrl, bytes: item.downloadDetails.bytes, path: item.downloadDetails.path, toolId: "" })) {
      openRightPreview({ name: item.title, url: item.downloadDetails.downloadUrl, mime: item.downloadDetails.mime, bytes: item.downloadDetails.bytes });
      return;
    }
    if (!item.toolId) return;
    window.dispatchEvent(new CustomEvent("viper:open-timeline", { detail: { messageId: item.messageId, toolId: item.toolId } }));
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent("viper:open-tool", { detail: { messageId: item.messageId, toolId: item.toolId } }));
    }, 50);
  };

  return (
    <li>
      <div onClick={navigateTo} className={cn("group flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-foreground/[0.035]", (item.toolId || item.downloadDetails) && "cursor-pointer")}>
        <ItemIcon kind={item.kind} title={item.title} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13.5px] font-medium text-foreground" title={item.title}>{item.title}</p>
          {item.subtitle || item.metadata ? (
            <p className="mt-0.5 truncate text-[12px] text-muted-foreground">{[item.subtitle, item.metadata].filter(Boolean).join(" · ")}</p>
          ) : null}
          {item.jobDetails?.progress ? (
            <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-[var(--brand-viper)]" style={{ width: `${item.jobDetails.progress.percentage}%` }} />
            </div>
          ) : null}
        </div>
        {item.downloadDetails ? (
          <div className="flex shrink-0 items-center opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
            <DownloadAction dl={item.downloadDetails} title={item.title} />
          </div>
        ) : null}
      </div>
    </li>
  );
}

const EXT_ICONS: readonly (readonly [RegExp, React.ComponentType<{ className?: string }>, string])[] = [
  [/\\.(png|jpe?g|webp|gif|svg)$/i, ImageIcon, "bg-violet-500"],
  [/\\.pdf$/i, FileText, "bg-red-500"],
  [/\\.(xlsx|xls|csv)$/i, FileSpreadsheet, "bg-emerald-500"],
];

function getIconMeta(kind: ArtifactKind, title?: string) {
  if (kind === "chart") return { Icon: BarChart2, tint: "bg-amber-500" };
  if (kind === "job") return { Icon: PlayCircle, tint: "bg-[var(--brand-viper)]" };
  if (kind === "image") return { Icon: ImageIcon, tint: "bg-violet-500" };
  if (title) {
    const extMatch = EXT_ICONS.find(([re]) => re.test(title));
    if (extMatch) return { Icon: extMatch[1], tint: extMatch[2] };
  }
  if (kind === "file") return { Icon: FileCode2, tint: "bg-sky-500" };
  return { Icon: Clock, tint: "bg-muted-foreground" };
}

function ItemIcon({ kind, title }: { readonly kind: ArtifactKind; readonly title?: string }) {
  const { Icon, tint } = getIconMeta(kind, title);
  return (
    <span aria-hidden className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg text-white", tint)}>
      <Icon className="size-4" />
    </span>
  );
}
