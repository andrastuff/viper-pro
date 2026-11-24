"use client";

import * as React from "react";
import { ArrowRight, Code, FileText, Sparkles, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SkillSummary } from "@/lib/skills/types";

interface SkillCardProps {
  readonly skill: SkillSummary;
  readonly onSelect: (skill: SkillSummary) => void;
  readonly onRun: (skill: SkillSummary) => void;
  readonly onDelete?: (skill: SkillSummary) => void;
}

function CardBadge({ isBuiltin, version }: { readonly isBuiltin: boolean; readonly version?: string | undefined }) {
  const badgeStyle = isBuiltin
    ? "border-border/60 bg-muted/60 text-muted-foreground"
    : "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400";
  return (
    <div className="flex items-center gap-1.5 shrink-0">
      {version ? (
        <span className="rounded px-1.5 py-0.5 font-mono text-[9px] text-muted-foreground/80 bg-muted/40">
          v{version}
        </span>
      ) : null}
      <span className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${badgeStyle}`}>
        {isBuiltin ? "Bawaan" : "Kustom"}
      </span>
    </div>
  );
}

function TagsRow({ tags }: { readonly tags?: readonly string[] | undefined }) {
  if (!tags || tags.length === 0) return null;
  const displayTags = tags.slice(0, 3);
  const remaining = tags.length - 3;
  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-1">
      {displayTags.map((tag) => (
        <span
          key={tag}
          className="rounded-md border border-border/50 bg-muted/30 px-1.5 py-0.5 text-[10px] text-muted-foreground transition hover:bg-muted/60"
        >
          #{tag}
        </span>
      ))}
      {remaining > 0 ? (
        <span className="text-[10px] text-muted-foreground/70">+{remaining}</span>
      ) : null}
    </div>
  );
}

function CardActions({
  skill,
  isBuiltin,
  onSelect,
  onRun,
  onDelete,
}: {
  readonly skill: SkillSummary;
  readonly isBuiltin: boolean;
  readonly onSelect: (s: SkillSummary) => void;
  readonly onRun: (s: SkillSummary) => void;
  readonly onDelete?: (s: SkillSummary) => void;
}) {
  return (
    <div className="flex items-center gap-1">
      {!isBuiltin && onDelete ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => onDelete(skill)}
          aria-label={`Hapus ${skill.name}`}
          className="size-7 text-muted-foreground hover:text-rose-500"
        >
          <Trash2 className="size-3.5" />
        </Button>
      ) : null}
      <Button type="button" variant="ghost" size="sm" onClick={() => onSelect(skill)} className="h-7 px-2 text-xs">
        <FileText className="mr-1 size-3" /> SOP
      </Button>
      <Button type="button" variant="default" size="sm" onClick={() => onRun(skill)} className="h-7 px-2 text-xs gap-1">
        Gunakan <ArrowRight className="size-3" />
      </Button>
    </div>
  );
}

export function SkillCard({ skill, onSelect, onRun, onDelete }: SkillCardProps) {
  const isBuiltin = Boolean(skill.isBuiltin);
  return (
    <div className="group flex flex-col justify-between rounded-xl border border-border/80 bg-card/60 p-4 shadow-2xs backdrop-blur-xs transition-all duration-150 hover:border-border hover:bg-card/95 hover:shadow-xs">
      <div>
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex size-7 items-center justify-center rounded-lg bg-[var(--brand-viper)]/10 text-[var(--brand-viper)] transition group-hover:bg-[var(--brand-viper)]/20">
              <Sparkles className="size-3.5" />
            </span>
            <h4 className="text-sm font-semibold text-foreground group-hover:text-[var(--brand-viper)] transition-colors">
              {skill.name}
            </h4>
          </div>
          <CardBadge isBuiltin={isBuiltin} version={skill.version} />
        </div>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground line-clamp-2">
          {skill.description || "Tidak ada deskripsi"}
        </p>
        <TagsRow tags={skill.tags} />
      </div>

      <div className="mt-4 border-t border-border/50 pt-3">
        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1 font-mono text-[10px]">
            <Code className="size-3 text-muted-foreground/70" />
            {skill.scriptCount > 0 ? `${skill.scriptCount} skrip` : "SOP"}
          </span>
          <CardActions skill={skill} isBuiltin={isBuiltin} onSelect={onSelect} onRun={onRun} onDelete={onDelete} />
        </div>
      </div>
    </div>
  );
}
