"use client";

import * as React from "react";
import { Check, ChevronRight, Copy, Loader2 } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { argumentHint, formatDuration, isDeferredTool } from "@/lib/chat/timeline";
import type { ToolActivity } from "@/lib/chat/types";
import { cn } from "@/lib/utils";
import { toolIcon } from "./tool-icon";
import { extractFileDiff } from "@/lib/chat/line-diff";
import { FileDiff } from "./tool-views/FileDiff";
import { extractTerminalData } from "@/lib/chat/terminal";
import { TerminalView } from "./tool-views/TerminalView";
import { isRichTool, RichToolView } from "./tool-views/RichToolView";
import { AgentToolView, isAgentTool } from "./tool-views/AgentToolView";

/** Rail node shared by every step: a small circle on the timeline's vertical line. */
export function StepNode({ tone, pulse = false, children }: {
  readonly tone: "live" | "done" | "failed" | "muted"; readonly pulse?: boolean; readonly children: React.ReactNode;
}) {
  return (
    <span aria-hidden className={cn("absolute left-0 top-1 flex size-[18px] items-center justify-center rounded-full border bg-background",
      tone === "live" && "border-[var(--brand-viper)]/50 text-[var(--brand-viper)]",
      tone === "done" && "border-border text-muted-foreground",
      tone === "failed" && "border-destructive/40 text-destructive",
      tone === "muted" && "border-border text-muted-foreground/70",
      pulse && "viper-pulse")}>
      {children}
    </span>
  );
}

/** One tool call: icon, name, what it works on, duration; opens to its input and output. */
export function ToolStep({ tool, now, agentStatuses }: {
  readonly tool: ToolActivity; readonly now: number; readonly agentStatuses?: ReadonlyMap<string, string>;
}) {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  const id = React.useId();
  const deferred = isDeferredTool(tool);
  const hint = argumentHint(tool.arguments);
  const duration = toolDuration(tool, now);

  React.useEffect(() => {
    const handler = (event: Event) => {
      const custom = event as CustomEvent<{ toolId?: string }>;
      if (custom.detail?.toolId === tool.id) {
        setOpen(true);
        const el = document.getElementById(`tool-step-${tool.id}`);
        el?.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    };
    window.addEventListener("viper:open-tool", handler);
    return () => window.removeEventListener("viper:open-tool", handler);
  }, [tool.id]);

  return (
    <li id={`tool-step-${tool.id}`} className="@container/tool relative min-w-0 pl-7">
      <StepNode tone={toneOf(tool, deferred)} pulse={tool.status === "running"}>
        {React.createElement(toolIcon(tool.name), { className: "size-2.5", strokeWidth: 2 })}
      </StepNode>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={id} aria-label={t.activity.details(tool.title)}
        className="group/step flex min-h-6 w-full min-w-0 items-center gap-1.5 rounded-md py-0.5 text-left outline-none transition-colors hover:bg-muted/75 focus-visible:ring-2 focus-visible:ring-ring">
        <span title={tool.title} className={cn("min-w-0 max-w-[65%] truncate font-medium", tool.status === "failed" && !deferred ? "text-destructive" : "text-foreground/90")}>{tool.title}</span>
        {hint ? <code title={hint} className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-muted-foreground">{hint}</code> : null}
        <StatusText tool={tool} deferred={deferred} />
        <span className="ml-auto flex shrink-0 items-center gap-1 pl-2 text-xs tabular-nums text-muted-foreground">
          {duration}
          <ChevronRight className={cn("size-3.5 opacity-60 transition group-hover/step:opacity-100 group-focus-visible/step:opacity-100", open && "rotate-90 opacity-100")} />
        </span>
      </button>
      {open ? <ToolDetails id={id} tool={tool} agentStatuses={agentStatuses} /> : null}
    </li>
  );
}

/** Engine-clock duration; a running tool counts up to `now`. Absent in reloaded history. */
function toolDuration(tool: ToolActivity, now: number): string | null {
  if (tool.startedAt === undefined) return null;
  const end = tool.endedAt ?? (tool.status === "running" ? now : tool.startedAt);
  return formatDuration(end - tool.startedAt);
}

function toneOf(tool: ToolActivity, deferred: boolean): "live" | "failed" | "done" | "muted" {
  if (tool.status === "running") return "live";
  if (deferred) return "muted";
  return tool.status === "failed" ? "failed" : "done";
}

function StatusText({ tool, deferred }: { readonly tool: ToolActivity; readonly deferred: boolean }) {
  const { t, locale } = useI18n();
  if (tool.status === "running") {
    return (
      <span className="flex shrink-0 items-center gap-1 rounded-full bg-[var(--brand-viper)]/10 px-1.5 py-0.5 text-[11px] font-medium text-[var(--brand-viper)]">
        <Loader2 className="size-2.5 motion-safe:animate-spin" />
        <span className="sr-only @xs/tool:not-sr-only">{locale === "id" ? "Berjalan" : "Running"}</span>
      </span>
    );
  }
  if (deferred) return <span className="shrink-0 rounded-full bg-muted px-1.5 text-[11px] font-medium text-muted-foreground">{t.activity.deferred}</span>;
  if (tool.status === "failed") return <span className="shrink-0 rounded-full bg-destructive/10 px-1.5 text-[11px] font-medium text-destructive">{t.activity.failed}</span>;
  if (tool.status === "unknown") return <span className="shrink-0 rounded-full bg-amber-500/10 px-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-400">{t.activity.unknown}</span>;
  return null;
}

function ToolDetails({ id, tool, agentStatuses }: {
  readonly id: string; readonly tool: ToolActivity; readonly agentStatuses?: ReadonlyMap<string, string>;
}) {
  const { t } = useI18n();
  const diff = extractFileDiff(tool.name, tool.arguments);
  const terminal = extractTerminalData(tool);
  const args = tool.arguments && Object.keys(tool.arguments).length > 0 ? JSON.stringify(tool.arguments, null, 2) : null;

  if (isAgentTool(tool)) {
    return (
      <div id={id} className="mb-1.5 mt-1.5">
        <AgentToolView tool={tool} agentStatuses={agentStatuses} />
      </div>
    );
  }

  if (diff) {
    return (
      <div id={id} className="mb-1.5 mt-1.5 space-y-1.5">
        <FileDiff diff={diff} rawArguments={args} />
        <div className="overflow-hidden rounded-lg border border-border bg-muted/40">
          <Panel label={t.activity.result} text={tool.result || t.activity.noResult} />
        </div>
      </div>
    );
  }

  if (terminal) {
    return (
      <div id={id} className="mb-1.5 mt-1.5">
        <TerminalView terminal={terminal} />
      </div>
    );
  }

  if (isRichTool(tool)) {
    return (
      <div id={id} className="mb-1.5 mt-1.5 space-y-1.5">
        <RichToolView tool={tool} />
      </div>
    );
  }

  return (
    <div id={id} className="mb-1.5 mt-1.5 space-y-1.5">
      <div className="overflow-hidden rounded-lg border border-border bg-muted/40">
        <p className="border-b border-border px-3 py-1.5 font-mono text-[11px] text-muted-foreground">{tool.name}</p>
        {args ? <Panel label={t.activity.arguments} text={args} /> : null}
      </div>
      <div className="overflow-hidden rounded-lg border border-border bg-muted/40">
        <Panel label={t.activity.result} text={tool.result || t.activity.noResult} />
      </div>
    </div>
  );
}

function Panel({ label, text }: { readonly label: string; readonly text: string }) {
  return (
    <div className="border-b border-border last:border-b-0">
      <div className="flex items-center justify-between px-3 pt-1.5">
        <p className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
        <CopyText text={text} />
      </div>
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words px-3 pb-2 pt-1 font-mono text-xs leading-5 text-foreground">{text}</pre>
    </div>
  );
}

function CopyText({ text }: { readonly text: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = React.useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1200); } catch { /* blocked */ }
  };
  return (
    <button type="button" onClick={() => void copy()} aria-label={copied ? t.message.copied : t.message.copy} title={copied ? t.message.copied : t.message.copy}
      className="flex size-6 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
    </button>
  );
}
