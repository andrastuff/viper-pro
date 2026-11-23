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

function CardBadge({ isBuiltin }: { readonly isBuiltin: boolean }) {
  const style = isBuiltin
    ? "border-border/60 bg-muted/60 text-muted-foreground"
    : "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400";
  return (
    <span className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${style}`}>
      {isBuiltin ? "Bawaan" : "Kustom"}
    </span>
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
    <div className="flex flex-col justify-between rounded-xl border border-border/80 bg-card/60 p-4 shadow-2xs backdrop-blur-xs transition-colors hover:border-border hover:bg-card/90">
      <div>
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex size-7 items-center justify-center rounded-lg bg-[var(--brand-viper)]/10 text-[var(--brand-viper)]">
              <Sparkles className="size-3.5" />
            </span>
            <h4 className="text-sm font-semibold text-foreground">{skill.name}</h4>
          </div>
          <CardBadge isBuiltin={isBuiltin} />
        </div>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground line-clamp-2">
          {skill.description || "Tidak ada deskripsi"}
        </p>
      </div>

      <div className="mt-4 border-t border-border/50 pt-3">
        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Code className="size-3" />
            {skill.scriptCount > 0 ? `${skill.scriptCount} skrip` : "SOP saja"}
          </span>
          <CardActions skill={skill} isBuiltin={isBuiltin} onSelect={onSelect} onRun={onRun} onDelete={onDelete} />
        </div>
      </div>
    </div>
  );
}
