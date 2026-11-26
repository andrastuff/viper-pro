"use client";

import * as React from "react";
import { BarChart2, Clock, Download, Eye, FileCode2, FileSpreadsheet, FileText, Image as ImageIcon, Loader2, PlayCircle, X } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { useChat } from "@/lib/chat/use-chat";
import { extractConversationArtifacts, type ArtifactDownloadDetails, type ArtifactItem, type ArtifactKind } from "@/lib/chat/artifacts";
import { canPreview } from "@/lib/chat/downloads";
import { fetchArtifact, previewBlob, saveBlob } from "@/lib/viper/download";
import { cn } from "@/lib/utils";

type FilterTab = "all" | ArtifactKind;

export function ArtifactPanel({ open, onClose }: { readonly open: boolean; readonly onClose: () => void }) {
  const { state } = useChat();
  const { t } = useI18n();
  const [filter, setFilter] = React.useState<FilterTab>("all");
  const artifacts = React.useMemo(() => extractConversationArtifacts(state.messages), [state.messages]);

  const filtered = React.useMemo(() => {
    if (filter === "all") return artifacts;
    if (filter === "file") return artifacts.filter((a) => a.kind === "file" || a.kind === "image");
    return artifacts.filter((a) => a.kind === filter);
  }, [artifacts, filter]);

  if (!open) return null;

  return (
    <aside aria-label={t.artifacts.title(artifacts.length)}
      className="flex w-full md:w-80 shrink-0 flex-col border-l border-border bg-card text-foreground transition-all duration-200">
      <PanelHeader count={artifacts.length} onClose={onClose} />
      <FilterBar filter={filter} onSelect={setFilter} />
      <ItemList items={filtered} />
    </aside>
  );
}

function PanelHeader({ count, onClose }: { readonly count: number; readonly onClose: () => void }) {
  const { t } = useI18n();
  return (
    <div className="flex h-14 items-center justify-between border-b border-border px-4">
      <div className="flex items-center gap-2">
        <h2 className="font-semibold text-sm">{t.artifacts.title(count)}</h2>
        <span className="flex h-5 items-center justify-center rounded-full bg-muted px-2 font-mono text-[11px] font-medium text-muted-foreground">
          {count}
        </span>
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
  const isPreviewable = canPreview({ mime: dl.mime, downloadUrl: dl.downloadUrl, bytes: dl.bytes, name: title, path: dl.path, toolId: "" });

  const handleAction = async (e: React.MouseEvent, preview: boolean) => {
    e.stopPropagation();
    if (busy) return;
    setBusy(true);
    try {
      const blob = await fetchArtifact(dl.downloadUrl);
      if (preview) previewBlob(blob);
      else saveBlob(blob, title);
    } catch {
      // fallback
    } finally {
      setBusy(false);
    }
  };

  if (busy) return <Loader2 className="size-3.5 animate-spin text-muted-foreground" />;
  if (isPreviewable) {
    return (
      <button type="button" onClick={(e) => void handleAction(e, true)} title="Lihat preview"
        className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground">
        <Eye className="size-3.5" />
      </button>
    );
  }
  return (
    <button type="button" onClick={(e) => void handleAction(e, false)} title="Unduh file"
      className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground">
      <Download className="size-3.5" />
    </button>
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
  [/\.pdf$/i, FileText, "text-red-500"],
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
