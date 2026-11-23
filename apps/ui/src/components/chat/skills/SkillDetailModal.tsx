"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Code, FileText, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SkillDetail, SkillScriptInfo } from "@/lib/skills/types";

interface SkillDetailModalProps {
  readonly skill: SkillDetail | null;
  readonly onClose: () => void;
  readonly onRun: (name: string) => void;
}

function ScriptsList({ scripts }: { readonly scripts: readonly SkillScriptInfo[] }) {
  if (scripts.length === 0) return null;
  return (
    <div>
      <h4 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
        <Code className="size-3.5 text-[var(--brand-viper)]" /> Skrip Terkait:
      </h4>
      <ul className="mt-1.5 space-y-1">
        {scripts.map((sc) => (
          <li key={sc.relativePath} className="flex items-center justify-between rounded-lg border border-border/60 bg-muted/30 px-3 py-1.5 text-[11px]">
            <span className="font-mono">{sc.relativePath}</span>
            <span className="rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground uppercase">{sc.runtime}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DetailContent({ skill }: { readonly skill: SkillDetail }) {
  return (
    <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
      <ScriptsList scripts={skill.scripts} />
      <div>
        <h4 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <FileText className="size-3.5 text-[var(--brand-viper)]" /> Prosedur Operasional (SOP):
        </h4>
        <div className="mt-1.5 max-h-72 overflow-y-auto whitespace-pre-wrap rounded-xl border border-border/70 bg-background/80 p-4 font-mono text-[11px] leading-relaxed text-foreground">
          {skill.instructions}
        </div>
      </div>
    </div>
  );
}

const emptySubscribe = () => () => {};

export function SkillDetailModal({ skill, onClose, onRun }: SkillDetailModalProps) {
  const mounted = React.useSyncExternalStore(emptySubscribe, () => true, () => false);

  React.useEffect(() => {
    if (!skill) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKey, true);
    return () => window.removeEventListener("keydown", handleKey, true);
  }, [skill, onClose]);

  if (!skill || !mounted) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`SOP ${skill.name}`}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs animate-in fade-in-0 duration-150"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="flex max-h-[85dvh] w-full max-w-2xl flex-col rounded-2xl border border-border bg-card shadow-2xl">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div>
            <h3 className="text-base font-bold text-foreground">{skill.name}</h3>
            <p className="mt-0.5 text-xs text-muted-foreground line-clamp-1">{skill.metadata.description}</p>
          </div>
          <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label="Tutup" className="size-8">
            <X className="size-4" />
          </Button>
        </div>
        <DetailContent skill={skill} />
        <div className="flex items-center justify-between border-t border-border px-5 py-3">
          <Button type="button" variant="outline" size="sm" onClick={onClose} className="text-xs">Tutup</Button>
          <Button type="button" size="sm" onClick={() => { onRun(skill.name); onClose(); }} className="gap-1.5 text-xs">
            Gunakan di Chat <ArrowRight className="size-3.5" />
          </Button>
        </div>
      </div>
    </div>,
    document.body
  );
}
