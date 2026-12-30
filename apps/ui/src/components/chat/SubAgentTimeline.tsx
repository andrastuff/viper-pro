"use client";

import * as React from "react";
import { Bot, ChevronDown, CircleAlert, Hourglass, Loader2 } from "lucide-react";
import { terminalAgent, type AgentActivity } from "@/lib/agents/activity";
import {
  buildSubAgentSteps, collectSubAgentRuns, subAgentElapsed, subAgentNoticeLabel, subAgentPhaseKey,
  type SubAgentRun, type SubAgentStep,
} from "@/lib/agents/timeline";
import { remoteToolName } from "@/lib/chat/http-mapping";
import { partialLabel, type PartialKind } from "@/lib/chat/partial-label";
import { formatDuration, isLive } from "@/lib/chat/timeline";
import type { ChatMessage } from "@/lib/chat/types";
import { useAgentActivity } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { toolIcon } from "./tool-icon";
import { StepNode } from "./ToolStep";
import { useNow } from "./use-now";

type ActivityLabels = ReturnType<typeof useI18n>["t"]["activity"];

/**
 * Dedicated sub-agent execution cards rendered separately from the main timeline,
 * styled identically to `ActivityTimeline`: collapsible header + live tool rail.
 */
export function SubAgentTimeline({ message, compact = false }: { readonly message: ChatMessage; readonly compact?: boolean }) {
  const runs = React.useMemo(() => collectSubAgentRuns(message.tools), [message.tools]);
  const { locale } = useI18n();
  if (runs.length === 0) return null;
  const parentLive = isLive(message);
  return (
    <div
      className={cn("space-y-1.5 border-l-2 border-border/70", compact ? "ml-1.5 pl-2" : "ml-2.5 pl-3")}
      aria-label={locale === "en" ? "Sub-agent activity" : "Aktivitas sub-agent"}
    >
      {runs.map((run) => <SubAgentCard key={run.id} run={run} parentLive={parentLive} compact={compact} />)}
    </div>
  );
}

function settledOrCurrent(run: SubAgentRun, observedStatus: string | undefined): string {
  if (observedStatus) return observedStatus;
  return run.settledStatus ?? run.initialStatus;
}

const stepToolCount = (observedCount: number | undefined, steps: readonly SubAgentStep[]): number =>
  Math.max(observedCount ?? 0, steps.filter((step) => step.kind === "tool").length);

const endedPartialKind = (status: string, activity: AgentActivity | undefined): PartialKind | undefined =>
  status === "partial" ? activity?.history.at(-1)?.partialKind : undefined;

function useSubAgentState(run: SubAgentRun, parentLive: boolean) {
  const settled = Boolean(run.settledStatus && terminalAgent(run.settledStatus));
  const observed = useAgentActivity(run.id, parentLive && !settled);
  const status = settledOrCurrent(run, observed?.activity.status);
  const cardLive = parentLive && !terminalAgent(status);
  const now = useNow(cardLive);
  const activity = observed?.activity;
  const steps = React.useMemo(() => buildSubAgentSteps(activity?.history ?? []), [activity?.history]);
  const elapsed = subAgentElapsed(run, activity, status, cardLive, now);
  return { status, partialKind: endedPartialKind(status, activity), cardLive, now, steps, toolCount: stepToolCount(activity?.toolCount, steps), elapsed, connected: observed?.connected };
}

function SubAgentCard({ run, parentLive, compact }: {
  readonly run: SubAgentRun; readonly parentLive: boolean; readonly compact: boolean;
}) {
  const state = useSubAgentState(run, parentLive);
  const [open, setOpen] = React.useState<boolean | null>(null);
  const expanded = open ?? state.cardLive;

  return (
    <section
      data-testid="sub-agent-timeline"
      className={cn("overflow-hidden rounded-xl border border-border bg-card text-muted-foreground shadow-xs", compact ? "text-xs" : "text-[13px]")}
    >
      <SubAgentHeader run={run} status={state.status} partialKind={state.partialKind} cardLive={state.cardLive} elapsed={state.elapsed} toolCount={state.toolCount} expanded={expanded} onToggle={() => setOpen(!expanded)} />
      {expanded ? <SubAgentBody run={run} status={state.status} cardLive={state.cardLive} steps={state.steps} now={state.now} connected={state.connected} /> : null}
    </section>
  );
}

function liveSummary(status: string, elapsed: string | null, labels: ActivityLabels, statusMap: Readonly<Record<string, string>>): string {
  if (elapsed) return labels.workingFor(elapsed);
  return statusMap[status] ?? labels.working;
}

function statusSummary(status: string, cardLive: boolean, elapsed: string | null, labels: ActivityLabels, statusMap: Readonly<Record<string, string>>, unfinished: string): string {
  if (cardLive && (status === "queued" || status === "running")) return liveSummary(status, elapsed, labels, statusMap);
  if (!cardLive && !terminalAgent(status)) return elapsed ? labels.pausedAfter(elapsed) : unfinished;
  if (status === "completed" && elapsed) return labels.doneIn(elapsed);
  return statusMap[status] ?? status;
}

function headerHeadline(name: string, status: string, cardLive: boolean, elapsed: string | null, labels: ActivityLabels, statusMap: Readonly<Record<string, string>>, unfinished: string): string {
  return `${name} · ${statusSummary(status, cardLive, elapsed, labels, statusMap, unfinished)}`;
}

function badgeToneClass(status: string, cardLive: boolean): string {
  if (cardLive && (status === "waiting_for_approval" || status === "waiting_for_input")) {
    return "bg-amber-500/12 text-amber-700 dark:text-amber-400";
  }
  if (cardLive) return "bg-[var(--brand-viper)]/12 text-[var(--brand-viper)]";
  if (!terminalAgent(status)) return "bg-muted text-muted-foreground";
  if (status === "failed" || status === "cancelled") return "bg-destructive/12 text-destructive";
  if (status === "partial") return "bg-amber-500/12 text-amber-700 dark:text-amber-400";
  return "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400";
}

function SubAgentHeaderIcon({ status, cardLive }: { readonly status: string; readonly cardLive: boolean }) {
  return (
    <span
      data-testid="sub-agent-badge"
      aria-hidden
      className={cn("flex size-5 shrink-0 items-center justify-center rounded-md", badgeToneClass(status, cardLive))}
    >
      <Bot className="size-3.5" />
    </span>
  );
}

function LiveHeaderState({ status, cardLive }: { readonly status: string; readonly cardLive: boolean }) {
  if (!cardLive) return null;
  if (status === "waiting_for_approval" || status === "waiting_for_input") {
    return <Hourglass className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />;
  }
  return <Loader2 className="size-3.5 shrink-0 animate-spin text-[var(--brand-viper)]" />;
}

function SubAgentHeader({ run, status, partialKind, cardLive, elapsed, toolCount, expanded, onToggle }: {
  readonly run: SubAgentRun; readonly status: string; readonly partialKind: PartialKind | undefined; readonly cardLive: boolean;
  readonly elapsed: string | null; readonly toolCount: number;
  readonly expanded: boolean; readonly onToggle: () => void;
}) {
  const { t, locale } = useI18n();
  const displayName = run.key || run.profile;
  const unfinished = locale === "en" ? "Ended" : "Berakhir";
  const headline = headerHeadline(displayName, status, cardLive, elapsed, t.activity,
    partialKind ? { ...t.agents.status, partial: partialLabel(partialKind, locale) } : t.agents.status, unfinished);
  const meta = [
    run.profile && run.profile !== displayName ? run.profile : null,
    toolCount > 0 ? t.activity.tools(toolCount) : null,
  ].filter((part): part is string => part !== null);

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expanded}
      aria-label={t.activity.toggle}
      className="flex w-full items-center gap-2.5 px-3 py-2 text-left outline-none transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <SubAgentHeaderIcon status={status} cardLive={cardLive} />
      <span role={cardLive ? "status" : undefined} className="min-w-0 truncate font-medium tabular-nums text-foreground">
        {headline}
      </span>
      <LiveHeaderState status={status} cardLive={cardLive} />
      {meta.length > 0 ? <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{meta.join(" · ")}</span> : null}
      <ChevronDown className={cn("ml-auto size-4 shrink-0 transition-transform", expanded && "rotate-180")} />
    </button>
  );
}

function SubAgentBody({ run, status, cardLive, steps, now, connected }: {
  readonly run: SubAgentRun; readonly status: string; readonly cardLive: boolean;
  readonly steps: readonly SubAgentStep[]; readonly now: number; readonly connected: boolean | undefined;
}) {
  const { t, locale } = useI18n();
  const showRail = steps.length > 0 || cardLive;
  return (
    <div>
      {run.task ? (
        <div className="border-t border-border bg-muted/20 px-3 py-2 text-xs leading-5 text-foreground/80">
          <span className="font-medium text-muted-foreground">{t.agents.task}: </span>
          <span className="line-clamp-2">{run.task}</span>
        </div>
      ) : null}
      {showRail ? (
        <ol className="relative space-y-1.5 border-t border-border px-3 py-2.5">
          <span aria-hidden className="absolute bottom-4 left-[20px] top-4 w-px bg-border" />
          {steps.map((step) => step.kind === "tool"
            ? <SubAgentToolRow key={step.id} step={step} cardLive={cardLive} now={now} />
            : <SubAgentNoticeRow key={step.id} step={step} locale={locale} />)}
          {cardLive ? <SubAgentLiveRow status={status} steps={steps} connected={connected} /> : null}
        </ol>
      ) : null}
      {run.report ? (
        <div className="border-t border-border bg-muted/20 px-3 py-2 text-xs">
          <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">{t.agents.reports}</p>
          <p className="max-h-48 overflow-auto whitespace-pre-wrap leading-5 text-foreground/90">{run.report}</p>
        </div>
      ) : null}
    </div>
  );
}

function toolStepTone(status: "running" | "succeeded" | "failed"): "live" | "failed" | "done" {
  if (status === "running") return "live";
  return status === "failed" ? "failed" : "done";
}

function toolStepDuration(startedAt: number | undefined, endedAt: number | undefined, running: boolean, now: number): string | null {
  if (startedAt === undefined) return null;
  const end = endedAt ?? (running ? now : undefined);
  return end === undefined ? null : formatDuration(Math.max(0, end - startedAt));
}

function ToolStepBadge({ status }: { readonly status: "running" | "succeeded" | "failed" }) {
  const { t } = useI18n();
  if (status === "running") {
    return (
      <span className="flex shrink-0 items-center gap-1 rounded-full bg-[var(--brand-viper)]/10 px-1.5 py-0.5 text-[11px] font-medium text-[var(--brand-viper)]">
        <Loader2 className="size-2.5 animate-spin" />
        <span>Menjalankan…</span>
      </span>
    );
  }
  if (status === "failed") {
    return <span className="shrink-0 rounded-full bg-destructive/10 px-1.5 text-[11px] font-medium text-destructive">{t.activity.failed}</span>;
  }
  return null;
}

function SubAgentToolRow({ step, cardLive, now }: {
  readonly step: Extract<SubAgentStep, { kind: "tool" }>; readonly cardLive: boolean; readonly now: number;
}) {
  const displayStatus = !cardLive && step.status === "running" ? "succeeded" : step.status;
  const duration = toolStepDuration(step.startedAt, step.endedAt, displayStatus === "running", now);
  const code = remoteToolName(step.tool);
  return (
    <li className="relative pl-7">
      <StepNode tone={toolStepTone(displayStatus)} pulse={displayStatus === "running"}>
        {React.createElement(toolIcon(step.tool), { className: "size-2.5", strokeWidth: 2 })}
      </StepNode>
      <div className="flex w-full min-w-0 items-center gap-2 py-0.5 text-left">
        <span className={cn("shrink-0 font-medium", displayStatus === "failed" ? "text-destructive" : "text-foreground/90")}>{step.title}</span>
        {code ? <code className="min-w-0 truncate rounded bg-muted px-1.5 py-px font-mono text-[11.5px] text-muted-foreground">{code}</code> : null}
        <ToolStepBadge status={displayStatus} />
        {duration ? <span className="ml-auto shrink-0 pl-2 text-xs tabular-nums text-muted-foreground">{duration}</span> : null}
      </div>
    </li>
  );
}

function SubAgentNoticeRow({ step, locale }: {
  readonly step: Extract<SubAgentStep, { kind: "notice" }>; readonly locale: string;
}) {
  const text = subAgentNoticeLabel(step.eventType, locale, step.partialKind);
  return (
    <li className="relative pl-7">
      <StepNode tone={step.tone === "failed" ? "failed" : "muted"}>
        {step.tone === "warning" ? <Hourglass className="size-2.5 text-amber-600 dark:text-amber-400" strokeWidth={2.5} />
          : step.tone === "failed" ? <CircleAlert className="size-2.5" strokeWidth={2.5} />
          : <span className="size-1 rounded-full bg-current" />}
      </StepNode>
      <span className={cn("inline-block py-0.5", step.tone === "warning" && "font-medium text-amber-700 dark:text-amber-400",
        step.tone === "failed" && "font-medium text-destructive", step.tone === "muted" && "text-foreground/80")}>
        {text}
      </span>
    </li>
  );
}

function SubAgentLiveRow({ status, steps, connected }: {
  readonly status: string; readonly steps: readonly SubAgentStep[]; readonly connected: boolean | undefined;
}) {
  const { t, locale } = useI18n();
  if (status === "waiting_for_approval" || status === "waiting_for_input") {
    const text = status === "waiting_for_approval" ? t.activity.waitingApproval : t.activity.waitingInput;
    return (
      <li className="relative pl-7">
        <StepNode tone="muted"><Hourglass className="size-2.5 text-amber-600 dark:text-amber-400" strokeWidth={2.5} /></StepNode>
        <span className="inline-block py-0.5 font-medium text-amber-700 dark:text-amber-400">{text}</span>
      </li>
    );
  }
  if (steps.some((step) => step.kind === "tool" && step.status === "running")) return null;
  const phase = connected === false
    ? (locale === "en" ? "Reconnecting stream…" : "Menghubungkan ulang pemantauan…")
    : t.activity[subAgentPhaseKey(steps)];
  return (
    <li className="relative pl-7">
      <StepNode tone="live" pulse><span className="size-1.5 rounded-full bg-current" /></StepNode>
      <span className="viper-shimmer py-0.5 font-medium text-foreground/90">{phase}</span>
    </li>
  );
}
