"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Code, FileText, History, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { browserSkills } from "@/lib/skills/service";
import type { SkillDetail, SkillScriptInfo, SkillVersionMeta } from "@/lib/skills/types";

interface SkillDetailModalProps {
  readonly skill: SkillDetail | null;
  readonly onClose: () => void;
  readonly onRun: (name: string) => void;
  readonly onChanged?: () => void;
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

function VersionHistorySection({
  versions,
  rollingBack,
  onRollback,
}: {
  readonly versions: readonly SkillVersionMeta[];
  readonly rollingBack: string | null;
  readonly onRollback: (versionId: string) => void;
}) {
  if (versions.length === 0) return null;
  return (
    <div>
      <h4 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
        <History className="size-3.5 text-[var(--brand-viper)]" /> Riwayat Versi ({versions.length}):
      </h4>
      <ul className="mt-1.5 space-y-1">
        {versions.slice(0, 6).map((ver) => (
          <li key={ver.versionId} className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/30 px-3 py-1.5 text-[11px]">
            <div className="min-w-0">
              <span className="font-mono font-medium text-foreground">{ver.versionId}</span>
              <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">{ver.reason}</span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={rollingBack !== null}
              onClick={() => onRollback(ver.versionId)}
              className="h-6 gap-1 px-2 text-[10.5px]"
            >
              <RotateCcw className="size-3" />
              {rollingBack === ver.versionId ? "Memulihkan..." : "Rollback"}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DetailContent({
  skill,
  versions,
  rollingBack,
  onRollback,
}: {
  readonly skill: SkillDetail;
  readonly versions: readonly SkillVersionMeta[];
  readonly rollingBack: string | null;
  readonly onRollback: (versionId: string) => void;
}) {
  return (
    <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
      <ScriptsList scripts={skill.scripts} />
      <VersionHistorySection versions={versions} rollingBack={rollingBack} onRollback={onRollback} />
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

export function SkillDetailModal({ skill, onClose, onRun, onChanged }: SkillDetailModalProps) {
  const mounted = React.useSyncExternalStore(emptySubscribe, () => true, () => false);
  const [versions, setVersions] = React.useState<readonly SkillVersionMeta[]>([]);
  const [rollingBack, setRollingBack] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!skill || skill.isBuiltin) { setVersions([]); return; }
    let active = true;
    browserSkills().versions(skill.name)
      .then((res) => { if (active && res.ok) setVersions(res.versions); })
      .catch(() => { if (active) setVersions([]); });
    return () => { active = false; };
  }, [skill]);

  const handleRollback = async (versionId: string) => {
    if (!skill) return;
    setRollingBack(versionId);
    try {
      await browserSkills().rollback(skill.name, versionId);
      onChanged?.();
      onClose();
    } catch {
      // keep modal open on failure
    } finally {
      setRollingBack(null);
    }
  };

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
        <DetailContent skill={skill} versions={versions} rollingBack={rollingBack} onRollback={(vid) => void handleRollback(vid)} />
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
