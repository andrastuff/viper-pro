"use client";

import * as React from "react";
import { BarChart2, Clock, Download, Eye, FileCode2, FileSpreadsheet, FileText, Image as ImageIcon, Loader2, PlayCircle, X } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { useChat } from "@/lib/chat/use-chat";
import { extractConversationArtifacts, type ArtifactDownloadDetails, type ArtifactItem, type ArtifactKind } from "@/lib/chat/artifacts";
import { canPreview } from "@/lib/chat/downloads";
import { fetchArtifact, saveBlob } from "@/lib/viper/download";
import { ArtifactLightbox, useBlobPreview } from "./tool-views/artifacts/ArtifactLightbox";
import { CodeGraphPanel } from "./CodeGraphPanel";
import { cn } from "@/lib/utils";

type FilterTab = "all" | ArtifactKind;
type PanelMode = "artifacts" | "graph";

const CODE_ACTIVITY_RE = /^os_(?:file_(?:read|write|edit)|code_(?:outline|navigate)|repo_map|project_check)$/;

export function ArtifactPanel({ open, onClose }: { readonly open: boolean; readonly onClose: () => void }) {
  const { state } = useChat();
  const { t } = useI18n();
  const [modeOverride, setModeOverride] = React.useState<{ readonly convId: string | null; readonly mode: PanelMode } | null>(null);
  const [filter, setFilter] = React.useState<FilterTab>("all");
  const artifacts = React.useMemo(() => extractConversationArtifacts(state.messages), [state.messages]);
  const hasCodeGraph = React.useMemo(() => state.messages.some((m) => m.tools.some((tool) => CODE_ACTIVITY_RE.test(tool.name))), [state.messages]);
  const activeOverride = modeOverride && modeOverride.convId === state.conversationId ? modeOverride.mode : null;
  const mode: PanelMode = activeOverride ?? (artifacts.length === 0 && hasCodeGraph ? "graph" : "artifacts");

  const filtered = React.useMemo(() => {
    if (filter === "all") return artifacts;
    if (filter === "file") return artifacts.filter((a) => a.kind === "file" || a.kind === "image");
    return artifacts.filter((a) => a.kind === filter);
  }, [artifacts, filter]);

  if (!open) return null;

  return (
    <aside aria-label={t.artifacts.title(artifacts.length)}
      className={cn(
        "flex w-full shrink-0 flex-col border-l border-border bg-card text-foreground transition-all duration-200",
        mode === "graph" ? "md:w-96" : "md:w-80",
      )}>
      <PanelHeader count={artifacts.length} mode={mode} hasCodeGraph={hasCodeGraph}
        onMode={(next) => setModeOverride({ convId: state.conversationId, mode: next })} onClose={onClose} />
      {mode === "graph" ? (
        <CodeGraphPanel />
      ) : (
        <>
          <FilterBar filter={filter} onSelect={setFilter} />
          <ItemList items={filtered} />
        </>
      )}
    </aside>
  );
}

function PanelHeader({ count, mode, hasCodeGraph, onMode, onClose }: {
  readonly count: number; readonly mode: PanelMode; readonly hasCodeGraph: boolean; readonly onMode: (m: PanelMode) => void; readonly onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex h-14 items-center justify-between border-b border-border px-3">
      <div className="flex items-center gap-1 rounded-lg bg-muted/60 p-0.5 text-xs">
        <button type="button" onClick={() => onMode("artifacts")}
          className={cn("flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition",
            mode === "artifacts" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground")}>
          <span>{t.artifacts.title(count)}</span>
          <span className="rounded-full bg-muted px-1.5 font-mono text-[10.5px] text-muted-foreground">{count}</span>
        </button>
        <button type="button" onClick={() => onMode("graph")}
          className={cn("flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition",
            mode === "graph" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground")}>
          <span>Graph</span>
          {hasCodeGraph ? <span aria-hidden className="size-1.5 rounded-full bg-[var(--brand-viper)]" /> : null}
        </button>
      </div>
      <button type="button" onClick={onClose} aria-label={t.artifacts.close}
        className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground">
        <X className="size-4" />
      </button>
    </div>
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
    <div className="flex items-center gap-1 border-b border-border px-3 py-1.5 text-xs">
      {tabs.map((tab) => (
        <button key={tab.id} type="button" onClick={() => onSelect(tab.id)}
          className={cn("rounded-md px-2 py-1 font-medium transition",
            filter === tab.id ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground")}>
          {tab.label}
        </button>
      ))}
    </div>
  );
}

function ItemList({ items }: { readonly items: readonly ArtifactItem[] }) {
  const { t } = useI18n();
  if (items.length === 0) {
    return <p className="p-4 text-center text-xs text-muted-foreground">{t.artifacts.empty}</p>;
  }

  return (
    <ul className="flex-1 overflow-auto divide-y divide-border/60 p-2 space-y-1">
      {items.map((item) => (
        <ArtifactRow key={item.id} item={item} />
      ))}
    </ul>
  );
}

function DownloadAction({ dl, title }: { readonly dl: ArtifactDownloadDetails; readonly title: string }) {
  const [busy, setBusy] = React.useState(false);
  const { preview, openBlob, close } = useBlobPreview();
  const downloadItem = React.useMemo(
    () => ({ mime: dl.mime, downloadUrl: dl.downloadUrl, bytes: dl.bytes, name: title, path: dl.path, toolId: "" }),
    [dl.mime, dl.downloadUrl, dl.bytes, dl.path, title],
  );
  const isPreviewable = canPreview(downloadItem);

  const handleAction = async (e: React.MouseEvent, wantPreview: boolean) => {
    e.stopPropagation();
    if (busy) return;
    setBusy(true);
    try {
      const blob = await fetchArtifact(dl.downloadUrl);
      if (wantPreview) openBlob(blob);
      else saveBlob(blob, title);
    } catch {
      // fallback
    } finally {
      setBusy(false);
    }
  };

  if (busy) return <Loader2 className="size-3.5 animate-spin text-muted-foreground" />;
  return (
    <>
      {isPreviewable ? (
        <button type="button" onClick={(e) => void handleAction(e, true)} title="Lihat preview"
          className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground">
          <Eye className="size-3.5" />
        </button>
      ) : (
        <button type="button" onClick={(e) => void handleAction(e, false)} title="Unduh file"
          className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground">
          <Download className="size-3.5" />
        </button>
      )}
      {preview ? (
        <ArtifactLightbox
          item={downloadItem}
          blobUrl={preview.url}
          onClose={close}
          onDownload={() => saveBlob(preview.blob, title)}
        />
      ) : null}
    </>
  );
}

function ArtifactRow({ item }: { readonly item: ArtifactItem }) {
  const navigateTo = () => {
    if (item.toolId) {
      window.dispatchEvent(new CustomEvent("viper:open-timeline", { detail: { messageId: item.messageId, toolId: item.toolId } }));
      setTimeout(() => {
        window.dispatchEvent(new CustomEvent("viper:open-tool", { detail: { messageId: item.messageId, toolId: item.toolId } }));
      }, 50);
    }
  };

  return (
    <li>
      <div onClick={navigateTo}
        className="group flex w-full items-start gap-2.5 rounded-lg p-2 text-left hover:bg-muted/40 transition cursor-pointer">
        <ItemIcon kind={item.kind} title={item.title} />
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="font-mono text-xs font-medium text-foreground truncate" title={item.title}>{item.title}</p>
          {item.subtitle ? <p className="text-[11px] text-muted-foreground truncate">{item.subtitle}</p> : null}
          {item.jobDetails?.progress ? (
            <div className="h-1 w-full overflow-hidden rounded-full bg-muted mt-1">
              <div className="h-full bg-[var(--brand-viper)]" style={{ width: `${item.jobDetails.progress.percentage}%` }} />
            </div>
          ) : null}
        </div>
        <div className="shrink-0 flex items-center gap-1">
          {item.metadata ? (
            <span className="font-mono text-[10.5px] text-muted-foreground">{item.metadata}</span>
          ) : null}
          {item.downloadDetails ? (
            <div className="flex items-center opacity-0 group-hover:opacity-100 transition-opacity ml-1">
              <DownloadAction dl={item.downloadDetails} title={item.title} />
            </div>
          ) : null}
        </div>
      </div>
    </li>
  );
}

const EXT_ICONS: readonly (readonly [RegExp, React.ComponentType<{ className?: string }>, string])[] = [
  [/\.(png|jpe?g|webp|gif|svg)$/i, ImageIcon, "text-purple-500"],
  [/\.pdf$/i, FileText, "text-rose-500"],
  [/\.(?:md|markdown)$/i, FileText, "text-blue-500"],
  [/\.(xlsx|xls|csv)$/i, FileSpreadsheet, "text-emerald-500"],
];

function getIconMeta(kind: ArtifactKind, title?: string) {
  if (kind === "chart") return { Icon: BarChart2, color: "text-amber-500" };
  if (kind === "job") return { Icon: PlayCircle, color: "text-[var(--brand-viper)]" };
  if (kind === "image") return { Icon: ImageIcon, color: "text-purple-500" };
  if (title) {
    const extMatch = EXT_ICONS.find(([re]) => re.test(title));
    if (extMatch) return { Icon: extMatch[1], color: extMatch[2] };
  }
  if (kind === "file") return { Icon: FileCode2, color: "text-blue-500" };
  return { Icon: Clock, color: "text-muted-foreground" };
}

function ItemIcon({ kind, title }: { readonly kind: ArtifactKind; readonly title?: string }) {
  const { Icon, color } = getIconMeta(kind, title);
  return <Icon className={cn("size-4 shrink-0 mt-0.5", color)} />;
}
