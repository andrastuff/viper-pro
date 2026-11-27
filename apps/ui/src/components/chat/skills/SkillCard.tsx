"use client";

import * as React from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SkillSummary } from "@/lib/skills/types";

interface SkillCardProps {
  readonly skill: SkillSummary;
  readonly onSelect: (skill: SkillSummary) => void;
  readonly onRun: (skill: SkillSummary) => void;
  readonly onDelete?: (skill: SkillSummary) => void;
}

/** First letter tile, tinted per skill so the list is scannable without decorative icons. */
const TINTS = ["bg-sky-500", "bg-violet-500", "bg-emerald-500", "bg-amber-500", "bg-rose-500", "bg-indigo-500", "bg-teal-500"];

function Monogram({ name }: { readonly name: string }) {
  const tint = TINTS[[...name].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % TINTS.length];
  return (
    <span aria-hidden className={`flex size-8 shrink-0 items-center justify-center rounded-lg text-[13px] font-semibold uppercase text-white ${tint}`}>
      {name.replace(/[^a-z0-9]/gi, "").charAt(0) || "S"}
    </span>
  );
}

function Meta({ skill, isBuiltin }: { readonly skill: SkillSummary; readonly isBuiltin: boolean }) {
  const parts = [skill.scriptCount > 0 ? `${skill.scriptCount} skrip` : "SOP", skill.version ? `v${skill.version}` : null,
    ...(skill.tags ?? []).slice(0, 2).map((tag) => `#${tag}`)].filter(Boolean);
  return (
    <span className="mt-0.5 flex items-center gap-1.5 truncate text-[11.5px] text-muted-foreground/80">
      <span className={isBuiltin ? "" : "text-emerald-700 dark:text-emerald-400"}>{isBuiltin ? "Bawaan" : "Kustom"}</span>
      {parts.map((part) => <React.Fragment key={part}><span aria-hidden>·</span><span>{part}</span></React.Fragment>)}
    </span>
  );
}

/** One skill as a list row (same language as the Plugins list): monogram, name, description, meta, actions. */
export function SkillCard({ skill, onSelect, onRun, onDelete }: SkillCardProps) {
  const isBuiltin = Boolean(skill.isBuiltin);
  return (
    <li className="group flex items-center gap-3 px-3.5 py-3 transition-colors hover:bg-foreground/[0.025]">
      <Monogram name={skill.name} />
      <div className="min-w-0 flex-1">
        <h4 className="truncate text-[14px] font-medium text-foreground">{skill.name}</h4>
        <p className="truncate text-[12.5px] text-muted-foreground">{skill.description || "Tidak ada deskripsi"}</p>
        <Meta skill={skill} isBuiltin={isBuiltin} />
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {!isBuiltin && onDelete ? (
          <Button type="button" variant="ghost" size="icon" onClick={() => onDelete(skill)} aria-label={`Hapus ${skill.name}`}
            className="size-8 text-muted-foreground opacity-0 transition-opacity hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100">
            <Trash2 className="size-3.5" />
          </Button>
        ) : null}
        <Button type="button" variant="ghost" size="sm" onClick={() => onSelect(skill)} className="h-8 px-2.5 text-xs text-muted-foreground">
          SOP
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => onRun(skill)} className="h-8 px-3 text-xs">
          Gunakan
        </Button>
      </div>
    </li>
  );
}
