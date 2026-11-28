"use client";

import * as React from "react";
import { Cloud, GitBranch } from "lucide-react";
import { cn } from "@/lib/utils";

export interface GitCommit {
  readonly hash: string;
  readonly subject: string;
  readonly refs: readonly string[];
  readonly outgoing: boolean;
  readonly head: boolean;
}

function RefChip({ name, current }: { readonly name: string; readonly current: boolean }) {
  const remote = name.includes("/");
  const tone = current ? "bg-sky-500 text-white" : remote ? "bg-orange-500 text-white" : "bg-muted text-foreground";
  return (
    <span className={cn("flex max-w-[9rem] shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium", tone)}>
      {remote ? <Cloud className="size-3 shrink-0" /> : <GitBranch className="size-3 shrink-0" />}
      <span className="truncate">{name}</span>
    </span>
  );
}

function Row({ commit, branch, first, last }: { readonly commit: GitCommit; readonly branch: string; readonly first: boolean; readonly last: boolean }) {
  const color = commit.outgoing ? "bg-orange-500" : "bg-sky-500";
  const line = commit.outgoing ? "bg-orange-500/70" : "bg-sky-500/50";
  return (
    <li title={`${commit.hash} ${commit.subject}`} className="relative flex items-center gap-2 py-1 pl-6 text-[12.5px] hover:bg-foreground/[0.035]">
      <span aria-hidden className={cn("absolute left-[9px] w-px", line, first ? "top-1/2 bottom-0" : last ? "top-0 h-1/2" : "inset-y-0")} />
      <span aria-hidden className={cn("absolute left-[5px] size-[9px] rounded-full ring-2 ring-background", color, commit.head && "size-[11px] left-[4px] bg-background ring-sky-500")} />
      <span className={cn("min-w-0 flex-1 truncate", commit.head ? "font-semibold text-foreground" : "text-foreground/90")}>{commit.subject}</span>
      {commit.refs.map((r) => <RefChip key={r} name={r} current={r === branch} />)}
    </li>
  );
}

/** VS Code-style commit graph: a dotted "Outgoing Changes" header followed by one dot per commit. */
export function GitGraph({ commits, branch }: { readonly commits: readonly GitCommit[]; readonly branch: string }) {
  if (commits.length === 0) return null;
  const outgoing = commits.filter((c) => c.outgoing).length;
  return (
    <div className="flex min-h-0 flex-col">
      <div className="mb-1 flex items-center gap-2 text-[12.5px] font-semibold text-foreground">
        <span aria-hidden className="size-[11px] rounded-full border border-dashed border-sky-500" />
        {outgoing > 0 ? "Outgoing Changes" : "Recent Commits"}
        <span className="min-w-0 truncate text-[11.5px] font-normal text-muted-foreground">{branch}</span>
        {outgoing > 0 ? <span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-[11px] tabular-nums text-muted-foreground">{outgoing}</span> : null}
      </div>
      <ul className="max-h-[38vh] overflow-y-auto">
        {commits.map((c, i) => <Row key={c.hash} commit={c} branch={branch} first={i === 0} last={i === commits.length - 1} />)}
      </ul>
    </div>
  );
}
