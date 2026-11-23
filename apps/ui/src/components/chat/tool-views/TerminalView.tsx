"use client";

import * as React from "react";
import { Check, Copy, Terminal as TerminalIcon } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { ProgressState, TerminalData } from "@/lib/chat/terminal";
import { cn } from "@/lib/utils";

const COLLAPSED_LINE_COUNT = 20;

export function TerminalView({ terminal }: { readonly terminal: TerminalData }) {
  const [expanded, setExpanded] = React.useState(false);
  const totalLines = countOutputLines(terminal);
  const canExpand = totalLines > COLLAPSED_LINE_COUNT;

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-zinc-950 text-zinc-100 dark:bg-black">
      <TerminalHeader command={terminal.command} cwd={terminal.cwd} />
      <TerminalBody terminal={terminal} expanded={expanded} />
      {terminal.progress ? <TerminalProgressBar progress={terminal.progress} /> : null}
      <TerminalFooter terminal={terminal} canExpand={canExpand} expanded={expanded} totalLines={totalLines} onToggleExpand={() => setExpanded(!expanded)} />
    </div>
  );
}

function countOutputLines(terminal: TerminalData): number {
  const combined = (terminal.stdout ?? "") + "\n" + (terminal.stderr ?? "") + "\n" + terminal.rawOutput;
  return combined.split(/\r?\n/).filter((l) => l.length > 0).length;
}

function TerminalHeader({ command, cwd }: { readonly command: string; readonly cwd?: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = React.useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch { /* blocked */ }
  };

  return (
    <div className="flex items-center gap-2 border-b border-zinc-800 bg-zinc-900/60 px-3 py-1.5 font-mono text-xs text-zinc-300">
      <TerminalIcon className="size-3.5 shrink-0 text-zinc-400" />
      <span className="truncate text-zinc-100" title={command}>$ {command}</span>
      {cwd ? <span className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 text-[11px] text-zinc-400">in {cwd}</span> : null}
      <button type="button" onClick={() => void copy()} aria-label={copied ? t.terminal.copiedCommand : t.terminal.copyCommand}
        title={copied ? t.terminal.copiedCommand : t.terminal.copyCommand}
        className="ml-auto flex size-5 items-center justify-center rounded text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100">
        {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
      </button>
    </div>
  );
}

function TerminalBody({ terminal, expanded }: { readonly terminal: TerminalData; readonly expanded: boolean }) {
  const hasSplit = terminal.stdout !== undefined || terminal.stderr !== undefined;
  return (
    <div className={cn("overflow-auto p-3 font-mono text-xs leading-5", !expanded && "max-h-64")}>
      {hasSplit ? (
        <>
          {terminal.stdout ? <pre className="whitespace-pre-wrap break-words text-zinc-200">{terminal.stdout}</pre> : null}
          {terminal.stderr ? <pre className="whitespace-pre-wrap break-words text-rose-400/90">{terminal.stderr}</pre> : null}
        </>
      ) : (
        <pre className="whitespace-pre-wrap break-words text-zinc-200">{terminal.rawOutput || "No output"}</pre>
      )}
    </div>
  );
}

function TerminalProgressBar({ progress }: { readonly progress: ProgressState }) {
  const { t } = useI18n();
  return (
    <div className="border-t border-zinc-800/80 bg-zinc-900/40 px-3 py-2">
      <div className="flex items-center justify-between text-[11px] font-mono text-zinc-300 mb-1">
        <span>{t.terminal.progress}</span>
        <span className="tabular-nums font-semibold text-emerald-400">{progress.label ?? `${progress.percentage}%`}</span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
        <div className="h-full bg-[var(--brand-viper)] transition-all duration-300" style={{ width: `${progress.percentage}%` }} />
      </div>
    </div>
  );
}

interface FooterProps {
  readonly terminal: TerminalData;
  readonly canExpand: boolean;
  readonly expanded: boolean;
  readonly totalLines: number;
  readonly onToggleExpand: () => void;
}

function TerminalFooter({ terminal, canExpand, expanded, totalLines, onToggleExpand }: FooterProps) {
  const { t } = useI18n();
  const [copied, setCopied] = React.useState(false);

  const copy = async () => {
    try {
      const text = terminal.stdout !== undefined || terminal.stderr !== undefined
        ? [terminal.stdout, terminal.stderr].filter(Boolean).join("\n")
        : terminal.rawOutput;
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch { /* blocked */ }
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800 bg-zinc-900/60 px-3 py-1.5 text-xs">
      <div className="flex items-center gap-1.5">
        <ExitCodeBadge exitCode={terminal.exitCode} durationText={terminal.durationText} />
        {terminal.truncated ? <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-medium text-amber-400">{t.terminal.truncated}</span> : null}
        {terminal.cancelled ? <span className="rounded bg-zinc-700/50 px-1.5 py-0.5 text-[11px] font-medium text-zinc-300">{t.terminal.cancelled}</span> : null}
        {terminal.timedOut ? <span className="rounded bg-rose-500/10 px-1.5 py-0.5 text-[11px] font-medium text-rose-400">{t.terminal.timedOut}</span> : null}
      </div>
      <div className="flex items-center gap-2">
        {canExpand ? (
          <button type="button" onClick={onToggleExpand} className="font-mono text-[11px] text-zinc-400 hover:text-zinc-200">
            {expanded ? t.diff.collapse : t.diff.showAll(totalLines)}
          </button>
        ) : null}
        <button type="button" onClick={() => void copy()} aria-label={copied ? t.terminal.copiedOutput : t.terminal.copyOutput}
          title={copied ? t.terminal.copiedOutput : t.terminal.copyOutput}
          className="flex size-5 items-center justify-center rounded text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100">
          {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
        </button>
      </div>
    </div>
  );
}

function ExitCodeBadge({ exitCode, durationText }: { readonly exitCode?: number; readonly durationText?: string }) {
  const { t } = useI18n();
  if (exitCode === undefined) return null;
  const isSuccess = exitCode === 0;
  return (
    <span className={cn("rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums",
      isSuccess ? "bg-emerald-500/10 text-emerald-400" : "bg-rose-500/10 text-rose-400")}>
      {isSuccess ? t.terminal.exitSuccess(exitCode, durationText) : t.terminal.exitFailed(exitCode)}
    </span>
  );
}
