"use client";

import * as React from "react";
import { ArrowDown, ArrowDownToLine, ArrowUp, Check, CloudDownload, GitMerge, Loader2, MoreHorizontal, RefreshCw, X } from "lucide-react";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/menu";
import { cn } from "@/lib/utils";

export interface GitToolbarProps {
  readonly busy: boolean;
  readonly fileCount: number;
  readonly canCommit: boolean;
  readonly ahead: number;
  readonly behind: number;
  readonly hasUpstream: boolean;
  readonly branch: string;
  readonly branches: readonly string[];
  readonly onCommit: () => void;
  readonly onAction: (action: string, branch?: string) => void;
}

const SQUARE = "flex size-9 shrink-0 items-center justify-center rounded-xl border border-border/80 bg-card text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

const BLUE = "rounded-full border-0 bg-gradient-to-b from-blue-400 to-blue-600 text-white shadow-[0_2px_8px_rgba(59,130,246,0.45)] hover:from-blue-500 hover:to-blue-700 hover:text-white";

const QUICK = [
  { action: "fetch", label: "Fetch", Icon: CloudDownload, tone: BLUE },
  { action: "pull", label: "Pull", Icon: ArrowDown, tone: BLUE },
  { action: "push", label: "Push", Icon: ArrowUp, tone: BLUE },
] as const;

function QuickActions({ busy, onAction }: Pick<GitToolbarProps, "busy" | "onAction">) {
  return (
    <>
      {QUICK.map(({ action, label, Icon, tone }) => (
        <button key={action} type="button" disabled={busy} onClick={() => onAction(action)} title={label} aria-label={label} className={cn(SQUARE, tone)}>
          <Icon className="size-4" strokeWidth={2.5} />
        </button>
      ))}
    </>
  );
}

function SyncButton({ busy, ahead, behind, onAction }: Pick<GitToolbarProps, "busy" | "ahead" | "behind" | "onAction">) {
  return (
    <button type="button" disabled={busy} onClick={() => onAction("sync")} title="Sync changes (pull + push)" aria-label="Sync changes"
      className="flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/10 px-2.5 text-[12.5px] font-medium tabular-nums text-sky-600 outline-none transition-colors hover:from-blue-500 hover:to-blue-700/20 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 dark:text-sky-400">
      <RefreshCw className="size-3.5" />
      {behind > 0 ? <span className="flex items-center"><ArrowDown className="size-3" />{behind}</span> : null}
      {ahead > 0 ? <span className="flex items-center"><ArrowUp className="size-3" />{ahead}</span> : null}
    </button>
  );
}

function MoreMenu({ busy, branch, branches, onAction }: Pick<GitToolbarProps, "busy" | "branch" | "branches" | "onAction">) {
  const others = branches.filter((b) => b !== branch);
  return (
    <Menu side="bottom" align="end" wrapperClassName="shrink-0"
      trigger={({ toggle, ref, ...aria }) => (
        <button type="button" ref={ref} onClick={toggle} disabled={busy} title="Git actions" aria-label="Git actions" className={SQUARE} {...aria}>
          <MoreHorizontal className="size-4" />
        </button>
      )}>
      <MenuItem icon={<ArrowDownToLine />} onSelect={() => onAction("pull-rebase")}>Pull (rebase)</MenuItem>
      {others.length > 0 ? (
        <>
          <MenuSeparator />
          <MenuLabel>Merge ke {branch || "branch ini"}</MenuLabel>
          <div className="max-h-48 overflow-y-auto">
            {others.map((b) => <MenuItem key={b} icon={<GitMerge />} onSelect={() => onAction("merge", b)}>{b}</MenuItem>)}
          </div>
        </>
      ) : null}
      <MenuSeparator />
      <MenuItem icon={<X />} destructive onSelect={() => onAction("merge-abort")}>Abort merge</MenuItem>
    </Menu>
  );
}

/** One compact row: Commit (fills the width), Sync with ahead/behind counts, and a ⋯ menu with the other git actions. */
export function GitToolbar(props: GitToolbarProps) {
  const { busy, fileCount, canCommit, ahead, behind, hasUpstream, onCommit } = props;
  return (
    <div className="flex items-center gap-1.5">
      {fileCount > 0 ? (
        <button type="button" onClick={onCommit} disabled={!canCommit}
          className={cn("flex h-9 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full bg-gradient-to-b from-blue-400 to-blue-600 px-2.5 shadow-[0_2px_8px_rgba(59,130,246,0.45)] text-[13.5px] font-medium text-white shadow-xs outline-none transition-colors hover:from-blue-500 hover:to-blue-700 focus-visible:ring-2 focus-visible:ring-ring",
            "disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none")}>
          {busy ? <Loader2 className="size-4 shrink-0 animate-spin" /> : <Check className="size-4 shrink-0" />}
          <span className="truncate">Commit {fileCount}</span>
        </button>
      ) : <div className="flex-1" />}
      <QuickActions busy={busy} onAction={props.onAction} />
      {hasUpstream && (ahead > 0 || behind > 0) ? <SyncButton busy={busy} ahead={ahead} behind={behind} onAction={props.onAction} /> : null}
      <MoreMenu busy={busy} branch={props.branch} branches={props.branches} onAction={props.onAction} />
    </div>
  );
}
