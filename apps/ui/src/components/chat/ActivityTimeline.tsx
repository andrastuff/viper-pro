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
      if (!pinnedRef.current || el.querySelector('[aria-expanded="true"]')) return;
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
    if (live && el && pinnedRef.current && !el.querySelector('[aria-expanded="true"]')) {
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
        "relative space-y-1 overflow-y-auto border-t border-border/75 px-3 py-2 [overflow-wrap:anywhere]",
        "[&>li:not(:last-child)]:before:absolute [&>li]:before:top-3 [&>li]:before:left-[8.5px] [&>li]:before:h-[calc(100%+4px)] [&>li]:before:w-px [&>li]:before:bg-border",
        live ? (compact ? "max-h-[7.5rem]" : "max-h-[9.25rem]") : "max-h-[min(42dvh,22rem)]",
        "has-[button[aria-expanded=true]]:max-h-[min(52dvh,26rem)]",
      )}
    >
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

  const expanded = parts.expandable && (open ?? live);
  usePinActivityBottom(listRef, live && expanded, parts.entries.length, message);
  if (parts.empty) return null;
  return (
    <section className={cn("min-w-0 rounded-xl text-muted-foreground",
      expanded ? "overflow-hidden border border-border bg-card" : "max-w-full", compact ? "text-xs" : "text-[13px]")}>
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

function activityLabel(live: boolean, paused: boolean, elapsed: string | null, labels: ActivityLabels): string {
  if (live) return elapsed ? labels.workingFor(elapsed) : labels.working;
  if (paused) return elapsed ? labels.pausedAfter(elapsed) : labels.paused;
  if (elapsed) return labels.doneIn(elapsed);
  return labels.done;
}

function headerText(message: ChatMessage, visibleTools: readonly ToolActivity[], live: boolean, now: number, labels: ActivityLabels, subAgentCount: number, planLabel?: string | null) {
  const activity = message.activity;
  const elapsed = activity ? formatDuration((activity.endedAt ?? now) - activity.startedAt) : null;
  const count = visibleTools.length;
  const paused = !live && isLimitNotice(message.text);
  const label = activityLabel(live, paused, elapsed, labels);
  const steps = activity && activity.steps > 0 ? labels.steps(activity.steps) : null;
  const tools = count > 0 ? labels.tools(count) : null;
  const meta = [planLabel ?? null, steps, tools, subAgentCount > 0 ? labels.subAgents(subAgentCount) : null]
    .filter((part): part is string => part !== null && part !== label);
  return { label, meta, paused };
}

function useWaitingLabel(messageId: string, labels: ActivityLabels) {
  const { state } = useChat();
  if (state.status !== "waiting_for_approval" && state.status !== "waiting_for_input") return null;
  if (state.messages.findLast(m => m.role === "assistant")?.id !== messageId) return null;
  return state.status === "waiting_for_approval" ? labels.waitingApproval : labels.waitingInput;
}

function ActivityCounts({ meta, failed, unknown }: {
  readonly meta: readonly string[]; readonly failed: number; readonly unknown: number;
}) {
  const { t } = useI18n();
  return (
    <>
      {meta.length > 0 && <span className="text-muted-foreground before:mr-2 before:content-['·']">{meta.join(" · ")}</span>}
      {failed > 0 && <span className="font-medium text-destructive">{failed} {t.activity.failed}</span>}
      {unknown > 0 && <span className="text-amber-700 dark:text-amber-300">{unknown} {t.activity.unknown}</span>}
    </>
  );
}

function headerSummary(message: ChatMessage, paused: boolean, problems: number, ended: string, label: string) {
  if (message.budgetClosing && !isLive(message)) return ended;
  if (isLive(message) || paused || !problems) return label;
  const activity = message.activity;
  return activity?.endedAt ? `${ended} · ${formatDuration(activity.endedAt - activity.startedAt)}` : ended;
}

function HeaderContent({ message, live, label, meta, paused, expandable, expanded, runEndedLabel }: {
  readonly message: ChatMessage; readonly live: boolean; readonly label: string; readonly meta: readonly string[];
  readonly paused: boolean; readonly expandable: boolean; readonly expanded: boolean; readonly runEndedLabel: string;
}) {
  const { t } = useI18n();
  const waiting = useWaitingLabel(message.id, t.activity);
  const closed = !live && Boolean(message.budgetClosing);
  const failed = message.tools.filter(tool => tool.status === "failed" && !isDeferredTool(tool)).length;
  const unknown = message.tools.filter(tool => tool.status === "unknown").length;
  const summary = headerSummary(message, paused, failed + unknown, runEndedLabel, label);
  return (
    <>
      <HeaderIcon live={live} paused={paused} failed={failed > 0} unknown={unknown > 0} waiting={Boolean(waiting)} closed={closed} />
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs leading-5 tabular-nums">
        <span role={live ? "status" : undefined} aria-live={waiting ? "polite" : "off"}
          className={cn("text-[13px] font-medium", waiting ? "text-amber-700 dark:text-amber-300" : "text-foreground/90")}>
          {waiting ?? summary}
        </span>
        <ActivityCounts meta={meta} failed={failed} unknown={unknown} />
      </span>
      {expandable && <ChevronDown className={cn("size-3.5 shrink-0 transition-transform", expanded && "rotate-180")} />}
    </>
  );
}

function Header({ message, visibleTools, live, now, subAgentCount, expandable, expanded, onToggle }: {
  readonly message: ChatMessage; readonly visibleTools: readonly ToolActivity[]; readonly live: boolean; readonly now: number;
  readonly subAgentCount: number; readonly expandable: boolean; readonly expanded: boolean; readonly onToggle: () => void;
}) {
  const { t } = useI18n();
  const descriptionId = React.useId();
  const plan = extractPlan(message.tools);
  const planLabel = plan && plan.totalSteps > 0 ? t.plan.stepProgress(plan.currentStep, plan.totalSteps) : null;
  const { label, meta, paused } = headerText(message, visibleTools, live, now, t.activity, subAgentCount, planLabel);
  const body = <HeaderContent message={message} live={live} label={label} meta={meta} paused={paused} expandable={expandable} expanded={expanded} runEndedLabel={t.activity.runEnded} />;
  if (!expandable) return <div className="flex w-full items-center gap-2.5 px-3 py-2">{body}</div>;
  return (
    <button type="button" onClick={onToggle} aria-expanded={expanded} aria-label={t.activity.toggle} aria-describedby={descriptionId}
      className={cn("flex max-w-full items-center gap-2 rounded-lg text-left outline-none transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        expanded ? "w-full px-3 py-2" : "-ml-1.5 px-1.5 py-1.5")}>
      <span id={descriptionId} className="contents">{body}</span>
    </button>
  );
}

function HeaderIcon({ live, failed, paused, unknown, waiting, closed }: {
  readonly live: boolean; readonly failed: boolean; readonly paused: boolean;
  readonly unknown: boolean; readonly waiting: boolean; readonly closed: boolean;
}) {
  if (waiting) return <Hourglass className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />;
  if (closed) return <CircleMinus className="size-4 shrink-0" />;
  if (live) return <Loader2 className="size-4 shrink-0 motion-safe:animate-spin text-[var(--brand-viper)]" />;
  if (paused) return <PauseCircle className="size-4 shrink-0 text-muted-foreground" />;
  if (failed) return <CircleAlert className="size-4 shrink-0 text-destructive" />;
  if (unknown) return <CircleAlert className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />;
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

/** The header carries requests for input, even when the list is collapsed. */
function LiveStatus({ message }: { readonly message: ChatMessage }) {
  const { t } = useI18n();
  if (useWaitingLabel(message.id, t.activity)) return null;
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
