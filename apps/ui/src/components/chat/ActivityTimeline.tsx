"use client";

import * as React from "react";
import { ChevronDown, CircleAlert, CircleCheck, CircleMinus, Hourglass, Loader2, PauseCircle } from "lucide-react";
import { isLimitNotice } from "@/lib/chat/auto-continue";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import { formatDuration, isDeferredTool, isLive, timelineOf } from "@/lib/chat/timeline";
import { extractPlan } from "@/lib/chat/plan";
import type { ChatMessage, ToolActivity } from "@/lib/chat/types";
import { cn } from "@/lib/utils";
import { StepNode, ToolStep } from "./ToolStep";
import { collectSubAgents, isAgentTool } from "./tool-views/AgentToolView";
import { useNow } from "./use-now";

const isHiddenAgentStep = (tool: ToolActivity | undefined): boolean =>
  Boolean(tool && isAgentTool(tool) && tool.status !== "failed");

function usePinActivityBottom(
  listRef: React.RefObject<HTMLOListElement | null>,
  live: boolean,
  entryCount: number,
  message: ChatMessage,
) {
  const pinnedRef = React.useRef(true);
  const trigger = `${entryCount}:${message.tools.length}:${message.activity?.steps ?? 0}`;

  React.useEffect(() => {
    const el = listRef.current;
    if (!live || !el) return;
    let raf = 0;
    const pin = () => {
      if (!pinnedRef.current) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (pinnedRef.current) el.scrollTop = el.scrollHeight;
      });
    };
    const onScroll = () => {
      pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 24;
    };
    pin();
    el.addEventListener("scroll", onScroll, { passive: true });
    const observer = typeof MutationObserver !== "undefined" ? new MutationObserver(pin) : null;
    observer?.observe(el, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener("scroll", onScroll);
      observer?.disconnect();
    };
  }, [live, listRef]);

  React.useEffect(() => {
    const el = listRef.current;
    if (live && el && pinnedRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [live, listRef, trigger]);
}

function renderEntry(entry: ReturnType<typeof timelineOf>[number], tools: ReadonlyMap<string, ToolActivity>, now: number, statuses: ReadonlyMap<string, string>) {
  if (entry.kind === "note") return <Note key={`note-${entry.id}`} text={entry.text} />;
  const tool = tools.get(entry.id);
  return tool ? <ToolStep key={`tool-${entry.id}`} tool={tool} now={now} agentStatuses={statuses} /> : null;
}

function activityParts(message: ChatMessage, live: boolean) {
  const entries = timelineOf(message);
  const tools = new Map(message.tools.map((tool) => [tool.id, tool]));
  const subAgents = collectSubAgents(message.tools);
  const visibleEntries = entries.filter((entry) => entry.kind !== "tool" || !isHiddenAgentStep(tools.get(entry.id)));
  const visibleTools = message.tools.filter((tool) => !isHiddenAgentStep(tool));
  const empty = !live && visibleEntries.length === 0 && subAgents.count === 0;
  return { entries, tools, subAgents, visibleEntries, visibleTools, empty, expandable: live || visibleEntries.length > 0 };
}

function TimelineList({ listRef, live, compact, entries, tools, now, statuses, message }: {
  readonly listRef: React.RefObject<HTMLOListElement | null>; readonly live: boolean; readonly compact: boolean;
  readonly entries: ReturnType<typeof timelineOf>; readonly tools: ReadonlyMap<string, ToolActivity>;
  readonly now: number; readonly statuses: ReadonlyMap<string, string>; readonly message: ChatMessage;
}) {
  return (
    <ol
      ref={listRef}
      className={cn(
        "relative space-y-1.5 border-t border-border px-3 py-2.5",
        live && (compact ? "max-h-56" : "max-h-72") + " overflow-y-auto overscroll-contain",
      )}
    >
      <span aria-hidden className="absolute bottom-4 left-[20px] top-4 w-px bg-border" />
      {entries.map((entry) => renderEntry(entry, tools, now, statuses))}
      {live ? <LiveStatus message={message} /> : null}
    </ol>
  );
}

/**
 * The answer's process as a card, top to bottom like a coding agent: a header with the run clock, then narration
 * and tools on a rail in the order they happened. Open while working, folded to its header when done.
 */
export function ActivityTimeline({ message, compact = false }: { readonly message: ChatMessage; readonly compact?: boolean }) {
  const live = isLive(message);
  const parts = activityParts(message, live);
  const [open, setOpen] = React.useState<boolean | null>(null);
  const listRef = React.useRef<HTMLOListElement>(null);
  const now = useNow(live);

  React.useEffect(() => {
    const handler = (event: Event) => {
      const custom = event as CustomEvent<{ messageId?: string }>;
      if (custom.detail?.messageId === message.id) setOpen(true);
    };
    window.addEventListener("viper:open-timeline", handler);
    return () => window.removeEventListener("viper:open-timeline", handler);
  }, [message.id]);

  usePinActivityBottom(listRef, live, parts.entries.length, message);
  if (parts.empty) return null;
  const expanded = parts.expandable && (open ?? live);
  return (
    <section className={cn("overflow-hidden rounded-xl border border-border bg-card text-muted-foreground shadow-xs", compact ? "text-xs" : "text-[13px]")}>
      <Header message={message} visibleTools={parts.visibleTools} live={live} now={now} subAgentCount={parts.subAgents.count} expandable={parts.expandable} expanded={expanded} onToggle={() => setOpen(!expanded)} />
      {expanded ? <TimelineList listRef={listRef} live={live} compact={compact} entries={parts.visibleEntries} tools={parts.tools} now={now} statuses={parts.subAgents.statuses} message={message} /> : null}
    </section>
  );
}

function Note({ text }: { readonly text: string }) {
  return (
    <li className="relative pl-7">
      <StepNode tone="muted"><span className="size-1 rounded-full bg-current" /></StepNode>
      <p className="whitespace-pre-wrap break-words py-0.5 leading-6 text-foreground/80">{text}</p>
    </li>
  );
}

type ActivityLabels = ReturnType<typeof useI18n>["t"]["activity"];

function activityLabel(live: boolean, paused: boolean, elapsed: string | null, count: number, labels: ActivityLabels): string {
  if (live) return elapsed ? labels.workingFor(elapsed) : labels.working;
  if (paused) return elapsed ? labels.pausedAfter(elapsed) : labels.paused;
  if (elapsed) return labels.doneIn(elapsed);
  return count > 0 ? labels.tools(count) : labels.done;
}

function headerText(message: ChatMessage, visibleTools: readonly ToolActivity[], live: boolean, now: number, labels: ActivityLabels, subAgentCount: number, planLabel?: string | null) {
  const activity = message.activity;
  const elapsed = activity ? formatDuration((activity.endedAt ?? now) - activity.startedAt) : null;
  const count = visibleTools.length;
  const paused = !live && isLimitNotice(message.text);
  const label = activityLabel(live, paused, elapsed, count, labels);
  const steps = planLabel ?? (activity && activity.steps > 0 ? labels.steps(activity.steps) : null);
  const tools = count > 0 ? labels.tools(count) : null;
  const meta = [steps, tools, subAgentCount > 0 ? labels.subAgents(subAgentCount) : null].filter((part): part is string => part !== null && part !== label);
  return { label, meta, paused };
}

function HeaderContent({ message, live, label, meta, paused, expandable, expanded, runEndedLabel }: {
  readonly message: ChatMessage; readonly live: boolean; readonly label: string; readonly meta: readonly string[];
  readonly paused: boolean; readonly expandable: boolean; readonly expanded: boolean; readonly runEndedLabel: string;
}) {
  const budgetClosed = !live && Boolean(message.budgetClosing);
  return (
    <>
      {budgetClosed ? <CircleMinus className="size-4 shrink-0 text-muted-foreground" />
        : <HeaderIcon live={live} paused={paused} failed={message.tools.some((tool) => tool.status === "failed" && !isDeferredTool(tool))} />}
      <span role={live ? "status" : undefined} className="truncate font-medium tabular-nums text-foreground">
        {budgetClosed ? runEndedLabel : label}
      </span>
      {meta.length > 0 ? <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{meta.join(" · ")}</span> : null}
      {expandable ? <ChevronDown className={cn("ml-auto size-4 shrink-0 transition-transform", expanded && "rotate-180")} /> : null}
    </>
  );
}

function Header({ message, visibleTools, live, now, subAgentCount, expandable, expanded, onToggle }: {
  readonly message: ChatMessage; readonly visibleTools: readonly ToolActivity[]; readonly live: boolean; readonly now: number;
  readonly subAgentCount: number; readonly expandable: boolean; readonly expanded: boolean; readonly onToggle: () => void;
}) {
  const { t } = useI18n();
  const plan = extractPlan(message.tools);
  const planLabel = plan && plan.totalSteps > 0 ? t.plan.stepProgress(plan.currentStep, plan.totalSteps) : null;
  const { label, meta, paused } = headerText(message, visibleTools, live, now, t.activity, subAgentCount, planLabel);
  const body = <HeaderContent message={message} live={live} label={label} meta={meta} paused={paused} expandable={expandable} expanded={expanded} runEndedLabel={t.activity.runEnded} />;
  if (!expandable) return <div className="flex w-full items-center gap-2.5 px-3 py-2">{body}</div>;
  return (
    <button type="button" onClick={onToggle} aria-expanded={expanded} aria-label={t.activity.toggle}
      className="flex w-full items-center gap-2.5 px-3 py-2 text-left outline-none transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
      {body}
    </button>
  );
}

function HeaderIcon({ live, failed, paused }: { readonly live: boolean; readonly failed: boolean; readonly paused: boolean }) {
  if (live) return <Loader2 className="size-4 shrink-0 animate-spin text-[var(--brand-viper)]" />;
  if (paused) return <PauseCircle className="size-4 shrink-0 text-muted-foreground" />;
  if (failed) return <CircleAlert className="size-4 shrink-0 text-destructive" />;
  return <CircleCheck className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />;
}

function livePhaseText({ tools, activity }: ChatMessage, labels: ActivityLabels): string {
  if (activity?.modelPhase === "tool_call") return labels.preparingTool;
  if (activity?.modelPhase === "reasoning") return labels.thinking;
  const last = tools.at(-1)?.name ?? "";
  if (/^(os_file_read|os_grep|os_glob|os_directory_list|search_web|read_page|skill_read)/.test(last)) {
    return labels.analyzing;
  }
  if (/^(os_file_write|os_file_edit)/.test(last)) {
    return labels.reviewing;
  }
  if (/^(os_shell_exec|python_execute|sandbox_exec|os_git_)/.test(last)) {
    return labels.evaluating;
  }
  return labels.thinking;
}

/** Bottom of the rail while working: waiting for the user, or thinking when no tool runs and no text streams. */
function LiveStatus({ message }: { readonly message: ChatMessage }) {
  const { state } = useChat();
  const { t } = useI18n();
  const latest = state.messages.findLast((m) => m.role === "assistant")?.id === message.id;
  if (latest && state.status === "waiting_for_approval") return <WaitingLine text={t.activity.waitingApproval} />;
  if (latest && state.status === "waiting_for_input") return <WaitingLine text={t.activity.waitingInput} />;
  if (message.tools.some((tool) => tool.status === "running")) return null;
  if (message.text !== "" && !message.activity?.thinking) return null;
  const phase = livePhaseText(message, t.activity);

  return (
    <li className="relative pl-7">
      <StepNode tone="live" pulse><span className="size-1.5 rounded-full bg-current" /></StepNode>
      <span aria-live="polite" className="viper-shimmer py-0.5 font-medium text-foreground/90">{phase}</span>
    </li>
  );
}

function WaitingLine({ text }: { readonly text: string }) {
  return (
    <li className="relative pl-7">
      <StepNode tone="muted"><Hourglass className="size-2.5 text-amber-600 dark:text-amber-400" strokeWidth={2.5} /></StepNode>
      <span className="inline-block py-0.5 font-medium text-amber-700 dark:text-amber-400">{text}</span>
    </li>
  );
}
