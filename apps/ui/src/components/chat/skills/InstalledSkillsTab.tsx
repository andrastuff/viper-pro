"use client";

import * as React from "react";
import { Loader2, RefreshCw, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SkillSummary } from "@/lib/skills/types";
import { SkillCard } from "./SkillCard";
import { ClaudeLogo } from "@/components/plugins/BrandIcons";

interface InstalledSkillsTabProps {
  readonly skills: readonly SkillSummary[];
  readonly loading: boolean;
  readonly onRefresh: () => void;
  readonly onSelect: (skill: SkillSummary) => void;
  readonly onRun: (skill: SkillSummary) => void;
  readonly onDelete: (skill: SkillSummary) => void;
  readonly onOpenClaudeCode?: () => void;
}

type FilterCategory = "all" | "builtin" | "custom" | "debugging" | "agent" | "data" | "docs";

const FILTER_PILLS: readonly { readonly id: FilterCategory; readonly label: string }[] = [
  { id: "all", label: "Semua" },
  { id: "builtin", label: "Skill Bawaan" },
  { id: "custom", label: "Skill Kustom" },
  { id: "debugging", label: "Debugging & QA" },
  { id: "agent", label: "AI & Agents" },
  { id: "data", label: "Data & ML" },
  { id: "docs", label: "Docs & Media" },
];

function matchCategory(s: SkillSummary, cat: FilterCategory): boolean {
  if (cat === "all") return true;
  if (cat === "builtin") return Boolean(s.isBuiltin);
  if (cat === "custom") return !s.isBuiltin;
  const tags = (s.tags ?? []).map((t) => t.toLowerCase());
  const name = s.name.toLowerCase();
  if (cat === "debugging") {
    return tags.some((t) => t.includes("debug") || t.includes("tdd") || t.includes("quality") || t.includes("review")) || name.includes("debug");
  }
  if (cat === "agent") {
    return tags.some((t) => t.includes("agent") || t.includes("claude") || t.includes("codex") || t.includes("computer-use") || t.includes("automation"));
  }
  if (cat === "data") {
    return tags.some((t) => t.includes("data") || t.includes("ml") || t.includes("kaggle") || t.includes("tabular") || t.includes("database") || t.includes("postgres"));
  }
  if (cat === "docs") {
    return tags.some((t) => t.includes("doc") || t.includes("slideshow") || t.includes("diagram") || t.includes("citations") || t.includes("arxiv"));
  }
  return true;
}

function SearchControls({
  search,
  onSearchChange,
  loading,
  onRefresh,
}: {
  readonly search: string;
  readonly onSearchChange: (val: string) => void;
  readonly loading: boolean;
  readonly onRefresh: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="relative flex-1">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
        <input
          type="text"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Cari skill…"
          className="h-9 w-full rounded-lg border border-border/80 bg-background pl-8 pr-7 text-[13px] text-foreground placeholder:text-muted-foreground outline-none transition-shadow focus-visible:border-[var(--brand-viper)]/50 focus-visible:ring-4 focus-visible:ring-[var(--brand-viper)]/10"
        />
        {search ? (
          <button
            type="button"
            onClick={() => onSearchChange("")}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
          >
            <X className="size-3" />
          </button>
        ) : null}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={onRefresh}
        aria-label="Refresh katalog skill"
        className="size-9 shrink-0 text-muted-foreground"
      >
        <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
      </Button>
    </div>
  );
}

function FilterPillsBar({
  selected,
  onSelect,
  count,
  total,
  hasFilter,
  onReset,
}: {
  readonly selected: FilterCategory;
  readonly onSelect: (cat: FilterCategory) => void;
  readonly count: number;
  readonly total: number;
  readonly hasFilter: boolean;
  readonly onReset: () => void;
}) {
  return (
    <>
      <div className="-mx-1 flex items-center gap-1 overflow-x-auto px-1 no-scrollbar">
        {FILTER_PILLS.map((pill) => (
          <button
            key={pill.id}
            type="button"
            onClick={() => onSelect(pill.id)}
            className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-[12.5px] transition-colors ${
              selected === pill.id
                ? "bg-foreground text-background"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            }`}
          >
            {pill.label}
          </button>
        ))}
      </div>
      <div className="flex items-center justify-between px-1 text-[12px] text-muted-foreground">
        <span>
          Menampilkan <strong className="font-semibold text-foreground">{count}</strong> dari {total} skill
        </span>
        {hasFilter ? (
          <button type="button" onClick={onReset} className="text-[11px] text-[var(--brand-viper)] hover:underline">
            Reset filter
          </button>
        ) : null}
      </div>
    </>
  );
}

function EmptyOrLoadingState({
  loading,
  hasFilter,
  onReset,
}: {
  readonly loading: boolean;
  readonly hasFilter: boolean;
  readonly onReset: () => void;
}) {
  if (loading) {
    return (
      <div className="flex h-40 items-center justify-center text-xs text-muted-foreground">
        <Loader2 className="mr-2 size-4 animate-spin text-[var(--brand-viper)]" /> Memuat katalog skill...
      </div>
    );
  }
  return (
    <div className="flex h-36 flex-col items-center justify-center rounded-xl border border-dashed border-border/70 text-center p-4">
      <p className="text-xs font-semibold text-foreground">Tidak ada skill yang cocok</p>
      <p className="text-[11px] text-muted-foreground mt-1 max-w-sm">
        Tidak ditemukan skill untuk filter saat ini. Coba gunakan kata kunci pencarian lain atau pasang skill baru.
      </p>
      {hasFilter && (
        <Button type="button" variant="outline" size="sm" onClick={onReset} className="mt-3 h-7 text-xs">
          Tampilkan Semua Skill
        </Button>
      )}
    </div>
  );
}

function SkillsGrid({
  items,
  onSelect,
  onRun,
  onDelete,
}: {
  readonly items: readonly SkillSummary[];
  readonly onSelect: (skill: SkillSummary) => void;
  readonly onRun: (skill: SkillSummary) => void;
  readonly onDelete: (skill: SkillSummary) => void;
}) {
  return (
    <ul className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/80 bg-card">
      {items.map((skill) => (
        <SkillCard key={skill.name} skill={skill} onSelect={onSelect} onRun={onRun} onDelete={onDelete} />
      ))}
    </ul>
  );
}

function ClaudeCodeBanner({ onOpen }: { readonly onOpen?: () => void }) {
  if (!onOpen) return null;
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border/80 bg-card px-3.5 py-2.5">
      <ClaudeLogo className="size-7 shrink-0" />
      <p className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">
        <span className="font-medium text-foreground">Claude Pro</span> · pakai kuota langganan Anda langsung di Viper
      </p>
      <Button type="button" size="sm" variant="outline" onClick={onOpen} className="h-8 shrink-0 text-xs">Atur OAuth Bridge</Button>
    </div>
  );
}

export function InstalledSkillsTab({
  skills,
  loading,
  onRefresh,
  onSelect,
  onRun,
  onDelete,
  onOpenClaudeCode,
}: InstalledSkillsTabProps) {
  const [search, setSearch] = React.useState("");
  const [filterCat, setFilterCat] = React.useState<FilterCategory>("all");

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return skills.filter((s) => {
      if (!matchCategory(s, filterCat)) return false;
      if (!q) return true;
      const inName = s.name.toLowerCase().includes(q);
      const inDesc = s.description.toLowerCase().includes(q);
      const inTags = (s.tags ?? []).some((t) => t.toLowerCase().includes(q));
      return inName || inDesc || inTags;
    });
  }, [skills, search, filterCat]);

  const handleReset = () => { setSearch(""); setFilterCat("all"); };

  return (
    <div className="space-y-3">
      <ClaudeCodeBanner onOpen={onOpenClaudeCode} />
      <SearchControls search={search} onSearchChange={setSearch} loading={loading} onRefresh={onRefresh} />
      <FilterPillsBar
        selected={filterCat}
        onSelect={setFilterCat}
        count={filtered.length}
        total={skills.length}
        hasFilter={Boolean(search || filterCat !== "all")}
        onReset={handleReset}
      />
      {filtered.length === 0 ? (
        <EmptyOrLoadingState loading={loading && skills.length === 0} hasFilter={Boolean(search || filterCat !== "all")} onReset={handleReset} />
      ) : (
        <SkillsGrid items={filtered} onSelect={onSelect} onRun={onRun} onDelete={onDelete} />
      )}
    </div>
  );
}
