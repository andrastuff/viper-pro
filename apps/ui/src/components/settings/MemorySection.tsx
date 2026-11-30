"use client";

import * as React from "react";
import { Brain, FolderGit2, Sparkles, User } from "lucide-react";
import { InfoPopover } from "@/components/ui/info-popover";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { DreamingPanel } from "./DreamingPanel";
import { MemoryPanel } from "@/components/chat/MemoryPanel";
import { ProjectMemoryPanel } from "./ProjectMemoryPanel";
import { SettingsCard } from "./settings-ui";

type MemoryTab = "dreaming" | "personal" | "project";

function memoryCopy(isId: boolean) {
  return isId
    ? {
        overview: "Kelola bagaimana Viper mengingat preferensi pribadi Anda, fakta teknis proyek, dan konsolidasi memori otomatis di latar belakang.",
        tabs: [
          { id: "dreaming" as const, label: "Dreaming", icon: Sparkles, desc: "Memproses riwayat percakapan yang Anda izinkan di latar belakang untuk merangkum preferensi baru. Semua hasil masuk sebagai draf yang harus Anda setujui dulu." },
          { id: "personal" as const, label: "Memori Pribadi", icon: User, desc: "Preferensi dan kebiasaan pribadi Anda (mis. gaya bahasa, format jawaban) yang diingat Viper di semua proyek." },
          { id: "project" as const, label: "Memori Proyek", icon: FolderGit2, desc: "Fakta teknis, keputusan arsitektur, dan catatan error (pitfall) khusus untuk workspace atau proyek ini." },
        ],
      }
    : {
        overview: "Manage how Viper remembers your personal preferences, project technical facts, and background memory consolidation.",
        tabs: [
          { id: "dreaming" as const, label: "Dreaming", icon: Sparkles, desc: "Processes opted-in conversations in the background to draft new preferences. Every result stays a draft until you approve it." },
          { id: "personal" as const, label: "Personal Memory", icon: User, desc: "Your personal preferences and habits (e.g. language style, response format) remembered across all projects." },
          { id: "project" as const, label: "Project Memory", icon: FolderGit2, desc: "Technical facts, architecture decisions, and error pitfalls specific to this workspace or project." },
        ],
      };
}

function MemoryTabBar({ tabs, active, onSelect }: {
  readonly tabs: ReturnType<typeof memoryCopy>["tabs"];
  readonly active: MemoryTab;
  readonly onSelect: (tab: MemoryTab) => void;
}) {
  return (
    <div role="tablist" className="grid grid-cols-3 gap-1.5 rounded-xl border border-border/70 bg-muted/40 p-1">
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const selected = active === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onSelect(tab.id)}
            className={cn(
              "flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-all sm:text-sm",
              selected
                ? "bg-background text-foreground shadow-sm ring-1 ring-border/60"
                : "text-muted-foreground hover:bg-background/50 hover:text-foreground",
            )}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{tab.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function MemorySection() {
  const { t, locale } = useI18n();
  const [activeTab, setActiveTab] = React.useState<MemoryTab>("dreaming");
  const copy = memoryCopy(locale === "id");
  const current = copy.tabs.find((tab) => tab.id === activeTab) ?? copy.tabs[0];

  return (
    <SettingsCard
      id="memory"
      icon={<Brain />}
      title={t.memory.title}
      description={t.account.memoryDesc}
      info={<InfoPopover title={t.memory.title} description={copy.overview} />}
    >
      <div className="space-y-4">
        <MemoryTabBar tabs={copy.tabs} active={activeTab} onSelect={setActiveTab} />
        <div className="rounded-xl border border-border/70 bg-muted/10 p-4 sm:p-5">
          <div className="mb-4 flex items-center gap-1.5 border-b border-border/60 pb-3">
            <h3 className="text-sm font-semibold text-foreground">{current.label}</h3>
            <InfoPopover title={current.label} description={current.desc} />
          </div>
          {activeTab === "dreaming" ? <DreamingPanel /> : null}
          {activeTab === "personal" ? <MemoryPanel /> : null}
          {activeTab === "project" ? <ProjectMemoryPanel defaultOpen /> : null}
        </div>
      </div>
    </SettingsCard>
  );
}
