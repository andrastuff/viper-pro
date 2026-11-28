"use client";

import * as React from "react";
import { Check, Copy, FileCode2 } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { DiffHunk, DiffLine, FileDiffData } from "@/lib/chat/line-diff";
import { cn } from "@/lib/utils";

const COLLAPSED_LINE_THRESHOLD = 20;

export function FileDiff({ diff, rawArguments }: { readonly diff: FileDiffData; readonly rawArguments?: string | null }) {
  const { t } = useI18n();
  const [showRaw, setShowRaw] = React.useState(false);
  const [expanded, setExpanded] = React.useState(false);

  const totalLines = diff.hunks.reduce((acc, h) => acc + h.lines.length, 0);
  const canExpand = totalLines > COLLAPSED_LINE_THRESHOLD;

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card">
      <FileDiffHeader diff={diff} />
      {diff.isTooLarge ? (
        <p className="px-3 py-3 text-xs text-muted-foreground">{t.diff.tooLarge}</p>
      ) : (
        <DiffBody hunks={diff.hunks} expanded={expanded} />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/30 px-3 py-1.5 text-xs">
        {canExpand && !diff.isTooLarge ? (
          <button type="button" onClick={() => setExpanded(!expanded)} className="font-medium text-foreground/80 hover:text-foreground">
            {expanded ? t.diff.collapse : t.diff.showAll(totalLines)}
          </button>
        ) : <span />}
        {rawArguments ? (
          <button type="button" onClick={() => setShowRaw(!showRaw)} className="font-medium text-muted-foreground hover:text-foreground">
            {showRaw ? t.diff.formattedDiff : t.diff.rawInput}
          </button>
        ) : null}
      </div>
      {showRaw && rawArguments ? <RawArgsPanel raw={rawArguments} /> : null}
    </div>
  );
}

function FileDiffHeader({ diff }: { readonly diff: FileDiffData }) {
  const { t } = useI18n();
  const [copied, setCopied] = React.useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(formatUnifiedDiff(diff));
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch { /* blocked */ }
  };

  return (
    <div className="flex items-center gap-2 border-b border-border bg-muted/40 px-3 py-1.5 text-xs">
      <button
        type="button"
        onClick={() => {
          window.dispatchEvent(
            new CustomEvent("viper:open-diff-review", { detail: { path: diff.path } }),
          );
        }}
        className="flex items-center gap-1.5 min-w-0 flex-1 text-left hover:underline group"
        title="Buka Code Review Panel (Accept/Reject)"
      >
        <FileCode2 className="size-3.5 shrink-0 text-muted-foreground group-hover:text-[var(--brand-viper)]" />
        <span className="truncate font-mono font-medium text-foreground group-hover:text-[var(--brand-viper)]" title={diff.path}>{diff.path}</span>
        <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">{diff.label}</span>
      </button>
      <div className="ml-auto flex items-center gap-2">
        <AdditionsDeletions additions={diff.totalAdditions} deletions={diff.totalDeletions} />
        <button type="button" onClick={() => void copy()} aria-label={copied ? t.diff.copiedDiff : t.diff.copyDiff}
          title={copied ? t.diff.copiedDiff : t.diff.copyDiff}
          className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground">
          {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
        </button>
      </div>
    </div>
  );
}

function AdditionsDeletions({ additions, deletions }: { readonly additions: number; readonly deletions: number }) {
  return (
    <span className="flex items-center gap-1 font-mono text-[11px] font-semibold tabular-nums">
      {additions > 0 ? <span className="text-emerald-600 dark:text-emerald-400">+{additions}</span> : null}
      {deletions > 0 ? <span className="text-rose-600 dark:text-rose-400">−{deletions}</span> : null}
    </span>
  );
}

function DiffBody({ hunks, expanded }: { readonly hunks: readonly DiffHunk[]; readonly expanded: boolean }) {
  return (
    <div className={cn("overflow-auto font-mono text-xs leading-5", !expanded && "max-h-64")}>
      {hunks.map((hunk, idx) => (
        <div key={idx} className="border-b border-border/50 last:border-b-0">
          {hunk.header ? (
            <div className="bg-muted/50 px-3 py-0.5 text-[11px] text-muted-foreground">
              @@ {hunk.header} @@
            </div>
          ) : null}
          <div className="min-w-fit">
            {hunk.lines.map((line, lineIdx) => (
              <DiffLineRow key={lineIdx} line={line} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function DiffLineRow({ line }: { readonly line: DiffLine }) {
  const isAdd = line.type === "add";
  const isDel = line.type === "delete";
  return (
    <div className={cn("flex min-w-full items-baseline px-2 py-px hover:bg-muted/20",
      isAdd && "bg-emerald-500/10 text-emerald-950 dark:text-emerald-200",
      isDel && "bg-rose-500/10 text-rose-950 dark:text-rose-200",
      !isAdd && !isDel && "text-foreground/80")}>
      <span aria-hidden="true" className="w-8 shrink-0 select-none text-right font-mono text-[11px] tabular-nums text-muted-foreground/60">
        {line.oldLineNumber ?? ""}
      </span>
      <span aria-hidden="true" className="w-8 shrink-0 select-none text-right font-mono text-[11px] tabular-nums text-muted-foreground/60">
        {line.newLineNumber ?? ""}
      </span>
      <span aria-hidden="true" className="w-5 shrink-0 select-none text-center font-bold">
        {isAdd ? "+" : isDel ? "−" : " "}
      </span>
      <span className="flex-1 whitespace-pre pr-2">{line.content}</span>
    </div>
  );
}

function RawArgsPanel({ raw }: { readonly raw: string }) {
  return (
    <div className="border-t border-border bg-muted/20 p-2">
      <pre className="max-h-56 overflow-auto font-mono text-xs text-foreground/90">{raw}</pre>
    </div>
  );
}

function formatUnifiedDiff(diff: FileDiffData): string {
  const header = `--- a/${diff.path}\n+++ b/${diff.path}\n`;
  const body = diff.hunks.map((hunk) => {
    const hunkHeader = hunk.header ? `@@ ${hunk.header} @@\n` : "";
    const lines = hunk.lines.map((l) => `${l.type === "add" ? "+" : l.type === "delete" ? "-" : " "}${l.content}`).join("\n");
    return hunkHeader + lines;
  }).join("\n");
  return header + body;
}
