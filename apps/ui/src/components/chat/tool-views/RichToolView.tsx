"use client";

import * as React from "react";
import { Check, Copy, Cpu, FileText, Search } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { ToolActivity } from "@/lib/chat/types";
import { toolKind } from "@/lib/chat/tool-views";
import { splitLines } from "@/lib/chat/line-diff";

function hasDataKey(tool: ToolActivity, key: string): boolean {
  return Boolean(tool.resultData && typeof tool.resultData === "object" && key in tool.resultData);
}

/** Browser screenshots and login handovers are not rich step views: MessageItem shows them once under the answer (a second
 * handover card meant a second "done" button that messages the agent again). */
export function isRichTool(tool: ToolActivity): boolean {
  const kind = toolKind(tool.name);
  if (kind === "file-read") return hasDataKey(tool, "content");
  if (kind === "search") return hasDataKey(tool, "matches");
  if (kind === "system") return Boolean(tool.resultData && typeof tool.resultData === "object");
  if (kind === "python") return typeof tool.arguments?.code === "string";
  return false;
}

export function RichToolView({ tool }: { readonly tool: ToolActivity }) {
  const kind = toolKind(tool.name);
  if (kind === "file-read") return <FileReadView tool={tool} />;
  if (kind === "search") return <SearchView tool={tool} />;
  if (kind === "system") return <SystemStatsView tool={tool} />;
  if (kind === "python") return <PythonView tool={tool} />;
  return null;
}

function FileReadView({ tool }: { readonly tool: ToolActivity }) {
  const { t } = useI18n();
  const [copied, setCopied] = React.useState(false);
  const path = typeof tool.arguments?.path === "string" ? tool.arguments.path : "file";
  const startLine = typeof tool.arguments?.startLine === "number" ? tool.arguments.startLine : 1;
  const content = extractReadContent(tool);
  const lines = splitLines(content);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch { /* blocked */ }
  };

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card">
      <div className="flex items-center gap-2 border-b border-border bg-muted/40 px-3 py-1.5 text-xs">
        <FileText className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate font-mono font-medium text-foreground">{path}:{startLine}-{startLine + Math.max(0, lines.length - 1)}</span>
        <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">{t.richTools.linesCount(lines.length)}</span>
        <button type="button" onClick={() => void copy()} aria-label={copied ? t.message.copied : t.message.copy}
          className="ml-auto flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground">
          {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
        </button>
      </div>
      <div className="max-h-64 overflow-auto font-mono text-xs leading-5">
        {lines.map((line, idx) => (
          <div key={idx} className="flex min-w-full items-baseline px-2 py-px hover:bg-muted/20">
            <span aria-hidden="true" className="w-8 shrink-0 select-none text-right font-mono text-[11px] tabular-nums text-muted-foreground/60 mr-3">
              {startLine + idx}
            </span>
            <span className="flex-1 whitespace-pre text-foreground/90">{line}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function extractReadContent(tool: ToolActivity): string {
  if (tool.resultData && typeof tool.resultData === "object") {
    const data = tool.resultData as { content?: unknown };
    if (typeof data.content === "string") return data.content;
  }
  return tool.result ?? "";
}

interface MatchItem {
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

function SearchView({ tool }: { readonly tool: ToolActivity }) {
  const { t } = useI18n();
  const pattern = typeof tool.arguments?.pattern === "string" ? tool.arguments.pattern : "";
  const matches = extractSearchMatches(tool);
  const grouped = groupMatchesByFile(matches);

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card text-xs">
      <div className="flex items-center gap-2 border-b border-border bg-muted/40 px-3 py-1.5">
        <Search className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="font-mono font-medium text-foreground truncate">/ {pattern} /</span>
        <span className="ml-auto rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
          {matches.length > 0 ? t.richTools.matchesCount(matches.length) : t.richTools.noMatches}
        </span>
      </div>
      <div className="max-h-64 overflow-auto divide-y divide-border/60">
        {Array.from(grouped.entries()).map(([file, items]) => (
          <div key={file} className="p-2 space-y-1">
            <p className="font-mono font-semibold text-foreground/90 text-[11.5px] truncate" title={file}>{file}</p>
            <div className="font-mono text-xs pl-2 space-y-0.5 text-muted-foreground">
              {items.map((m, idx) => (
                <div key={idx} className="flex gap-2">
                  <span className="shrink-0 text-muted-foreground/60 tabular-nums">:{m.line}</span>
                  <span className="truncate text-foreground/80">{m.text}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function extractSearchMatches(tool: ToolActivity): MatchItem[] {
  if (tool.resultData && typeof tool.resultData === "object") {
    const data = tool.resultData as { matches?: unknown };
    if (Array.isArray(data.matches)) {
      return data.matches.filter((m): m is MatchItem => typeof m?.file === "string" && typeof m?.line === "number" && typeof m?.text === "string");
    }
  }
  return [];
}

function groupMatchesByFile(matches: readonly MatchItem[]): Map<string, MatchItem[]> {
  const grouped = new Map<string, MatchItem[]>();
  for (const m of matches) {
    const list = grouped.get(m.file) ?? [];
    list.push(m);
    grouped.set(m.file, list);
  }
  return grouped;
}

function SystemStatsView({ tool }: { readonly tool: ToolActivity }) {
  const { t } = useI18n();
  const data = tool.resultData as Record<string, unknown> | null;
  const mem = typeof data?.memoryUsagePercent === "number" ? data.memoryUsagePercent : null;
  const cores = typeof data?.cpuCores === "number" ? data.cpuCores : null;
  const platform = typeof data?.platform === "string" ? data.platform : null;

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card p-3 text-xs space-y-2.5">
      {platform ? <p className="font-mono text-[11px] text-muted-foreground truncate">{platform}</p> : null}
      <div className="grid grid-cols-2 gap-2">
        {mem !== null ? (
          <div className="rounded border border-border/80 bg-muted/30 p-2 space-y-1">
            <div className="flex justify-between text-[11px] font-medium text-muted-foreground">
              <span>{t.richTools.memoryUsage}</span>
              <span className="font-semibold text-foreground tabular-nums">{mem}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-[var(--brand-viper)]" style={{ width: `${mem}%` }} />
            </div>
          </div>
        ) : null}
        {cores !== null ? (
          <div className="rounded border border-border/80 bg-muted/30 p-2 flex items-center gap-2">
            <Cpu className="size-4 shrink-0 text-muted-foreground" />
            <div>
              <p className="text-[10.5px] uppercase font-semibold text-muted-foreground">{t.richTools.cpuLoad}</p>
              <p className="font-mono text-xs font-semibold text-foreground">{t.richTools.cores(cores)}</p>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function PythonView({ tool }: { readonly tool: ToolActivity }) {
  const { t } = useI18n();
  const [copied, setCopied] = React.useState(false);
  const code = typeof tool.arguments?.code === "string" ? tool.arguments.code : typeof tool.arguments?.file === "string" ? `python ${tool.arguments.file}` : "";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch { /* blocked */ }
  };

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card text-xs space-y-1.5">
      <div className="flex items-center justify-between border-b border-border bg-muted/40 px-3 py-1.5">
        <span className="font-mono font-semibold text-foreground/90">{t.richTools.pythonCode}</span>
        {code ? (
          <button type="button" onClick={() => void copy()} aria-label={copied ? t.richTools.copiedCode : t.richTools.copyCode}
            className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground">
            {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
          </button>
        ) : null}
      </div>
      {code ? <pre className="max-h-48 overflow-auto px-3 py-1 font-mono text-xs text-foreground/90">{code}</pre> : null}
    </div>
  );
}
