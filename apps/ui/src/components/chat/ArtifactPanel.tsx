"use client";

import * as React from "react";
import { BarChart2, Clock, FileCode2, PlayCircle, X } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { useChat } from "@/lib/chat/use-chat";
import { extractConversationArtifacts, type ArtifactItem, type ArtifactKind } from "@/lib/chat/artifacts";
import { cn } from "@/lib/utils";

type FilterTab = "all" | ArtifactKind;

export function ArtifactPanel({ open, onClose }: { readonly open: boolean; readonly onClose: () => void }) {
  const { state } = useChat();
  const { t } = useI18n();
  const [filter, setFilter] = React.useState<FilterTab>("all");
  const artifacts = React.useMemo(() => extractConversationArtifacts(state.messages), [state.messages]);

  const filtered = React.useMemo(() => {
    if (filter === "all") return artifacts;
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
      <h2 className="font-semibold text-sm">{t.artifacts.title(count)}</h2>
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

  const navigateTo = (item: ArtifactItem) => {
    if (item.toolId) {
      window.dispatchEvent(new CustomEvent("viper:open-timeline", { detail: { messageId: item.messageId, toolId: item.toolId } }));
      setTimeout(() => {
        window.dispatchEvent(new CustomEvent("viper:open-tool", { detail: { messageId: item.messageId, toolId: item.toolId } }));
      }, 50);
    }
  };

  return (
    <ul className="flex-1 overflow-auto divide-y divide-border/60 p-2 space-y-1">
      {items.map((item) => (
        <li key={item.id}>
          <button type="button" onClick={() => navigateTo(item)}
            className="flex w-full items-start gap-2.5 rounded-lg p-2 text-left hover:bg-muted/40 transition">
            <ItemIcon kind={item.kind} />
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="font-mono text-xs font-medium text-foreground truncate" title={item.title}>{item.title}</p>
              {item.subtitle ? <p className="text-[11px] text-muted-foreground truncate">{item.subtitle}</p> : null}
              {item.jobDetails?.progress ? (
                <div className="h-1 w-full overflow-hidden rounded-full bg-muted mt-1">
                  <div className="h-full bg-[var(--brand-viper)]" style={{ width: `${item.jobDetails.progress.percentage}%` }} />
                </div>
              ) : null}
            </div>
            {item.metadata ? (
              <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">{item.metadata}</span>
            ) : null}
          </button>
        </li>
      ))}
    </ul>
  );
}

function ItemIcon({ kind }: { readonly kind: ArtifactKind }) {
  if (kind === "file") return <FileCode2 className="size-4 shrink-0 text-muted-foreground mt-0.5" />;
  if (kind === "chart") return <BarChart2 className="size-4 shrink-0 text-muted-foreground mt-0.5" />;
  if (kind === "job") return <PlayCircle className="size-4 shrink-0 text-muted-foreground mt-0.5" />;
  return <Clock className="size-4 shrink-0 text-muted-foreground mt-0.5" />;
}
