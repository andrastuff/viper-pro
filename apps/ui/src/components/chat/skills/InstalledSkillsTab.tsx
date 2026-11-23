"use client";

import * as React from "react";
import { Loader2, RefreshCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SkillSummary } from "@/lib/skills/types";
import { SkillCard } from "./SkillCard";

interface InstalledSkillsTabProps {
  readonly skills: readonly SkillSummary[];
  readonly loading: boolean;
  readonly onRefresh: () => void;
  readonly onSelect: (skill: SkillSummary) => void;
  readonly onRun: (skill: SkillSummary) => void;
  readonly onDelete: (skill: SkillSummary) => void;
}

export function InstalledSkillsTab({
  skills,
  loading,
  onRefresh,
  onSelect,
  onRun,
  onDelete,
}: InstalledSkillsTabProps) {
  const [search, setSearch] = React.useState("");

  const filtered = skills.filter((s) => {
    const q = search.toLowerCase();
    return s.name.toLowerCase().includes(q) || (s.tags ?? []).some((t) => t.toLowerCase().includes(q));
  });

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari skill berdasarkan nama atau tag..."
            className="h-8 w-full rounded-lg border border-border/70 bg-background pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
        </div>
        <Button type="button" variant="outline" size="icon" onClick={onRefresh} aria-label="Refresh" className="size-8">
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
        </Button>
      </div>

      {loading && skills.length === 0 ? (
        <div className="flex h-36 items-center justify-center text-xs text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin text-[var(--brand-viper)]" /> Memuat katalog skill...
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex h-32 flex-col items-center justify-center rounded-xl border border-dashed border-border/60 text-center p-4">
          <p className="text-xs font-medium text-muted-foreground">Tidak ada skill yang cocok</p>
          <p className="text-[11px] text-muted-foreground/80 mt-0.5">Coba kata kunci lain atau pasang skill baru.</p>
        </div>
      ) : (
        <div className="grid gap-3 max-h-96 overflow-y-auto sm:grid-cols-2 pr-1">
          {filtered.map((skill) => (
            <SkillCard
              key={skill.name}
              skill={skill}
              onSelect={onSelect}
              onRun={onRun}
              onDelete={onDelete}
            />
          ))}
        </div>
      )}
    </div>
  );
}
