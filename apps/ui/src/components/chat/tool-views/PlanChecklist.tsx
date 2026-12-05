"use client";

import * as React from "react";
import { AlertTriangle, Check, ChevronDown, ListTodo, Loader2 } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { ChatMessage } from "@/lib/chat/types";
import { extractPlan, type PlanData, type PlanStatus } from "@/lib/chat/plan";
import { isLive } from "@/lib/chat/timeline";
import { cn } from "@/lib/utils";

type DisplayPlanStatus = PlanStatus | "unfinished";

export function PlanChecklist({ message }: { readonly message: ChatMessage }) {
  const plan = React.useMemo(() => extractPlan(message.tools), [message.tools]);
  const [expanded, setExpanded] = React.useState(true);
  if (!plan) return null;
  const status: DisplayPlanStatus = plan.status === "working" && !isLive(message) ? "unfinished" : plan.status;

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-3 text-xs shadow-xs">
      <PlanHeader plan={plan} status={status} expanded={expanded} onToggle={() => setExpanded(value => !value)} />
      {expanded ? (
        <>
          <PlanItems plan={plan} active={status === "working"} />
          {plan.blockers.length > 0 ? <PlanBlockers blockers={plan.blockers} /> : null}
        </>
      ) : null}
    </div>
  );
}

function PlanHeader({ plan, status, expanded, onToggle }: {
  readonly plan: PlanData; readonly status: DisplayPlanStatus; readonly expanded: boolean; readonly onToggle: () => void;
}) {
  const { t } = useI18n();
  const id = React.useId();
  const total = plan.completed.length + plan.next.length;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expanded}
      aria-labelledby={`${id}-goal ${total > 0 ? `${id}-count ` : ""}${id}-status`}
      className={cn(
        "flex w-full flex-wrap items-start justify-between gap-x-3 gap-y-2 rounded-sm text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring",
        expanded && "border-b border-border pb-3",
      )}
    >
      <span className="flex min-w-0 flex-[1_1_14rem] items-start gap-2">
        <ListTodo className="mt-0.5 size-4 shrink-0 text-[var(--brand-viper)]" />
        <span id={`${id}-goal`} className="font-semibold leading-5 text-card-foreground wrap-anywhere">
          {plan.goal || t.plan.title}
        </span>
      </span>
      <span className="ml-auto flex items-center gap-1.5">
        {total > 0 ? (
          <span id={`${id}-count`} className="rounded-md bg-muted px-1.5 py-0.5 text-[10.5px] font-medium tabular-nums text-card-foreground">
            {plan.completed.length}/{total}
          </span>
        ) : null}
        <PlanStatusChip id={`${id}-status`} status={status} />
        <ChevronDown className={cn("size-3.5 text-muted-foreground transition-transform", expanded && "rotate-180")} />
      </span>
    </button>
  );
}

function PlanStatusChip({ id, status }: { readonly id: string; readonly status: DisplayPlanStatus }) {
  const { t } = useI18n();
  const label = t.plan.status[status] ?? status;
  return (
    <span id={id} className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold",
      status === "done" && "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
      status === "working" && "bg-indigo-500/10 text-indigo-800 dark:text-indigo-300",
      status === "blocked" && "bg-amber-500/10 text-amber-900 dark:text-amber-300",
      (status === "planned" || status === "unfinished") && "bg-muted text-card-foreground")}>
      {label}
    </span>
  );
}

function CheckSquare({ state }: { readonly state: "done" | "active" | "pending" }) {
  if (state === "done") {
    return (
      <span aria-hidden className="mt-1 flex size-4 shrink-0 items-center justify-center rounded-[5px] bg-emerald-700 text-white shadow-2xs dark:bg-emerald-400 dark:text-emerald-950">
        <Check className="size-2.5" strokeWidth={3} />
      </span>
    );
  }
  if (state === "active") {
    return (
      <span aria-hidden className="mt-1 flex size-4 shrink-0 items-center justify-center rounded-[5px] border border-indigo-600 bg-indigo-500/10 text-indigo-800 dark:border-indigo-400 dark:text-indigo-300">
        <Loader2 className="size-2.5 motion-safe:animate-spin" />
      </span>
    );
  }
  return <span aria-hidden className="mt-1 size-4 shrink-0 rounded-[5px] border border-muted-foreground/75 bg-background" />;
}

function PlanItems({ plan, active }: { readonly plan: PlanData; readonly active: boolean }) {
  const { t } = useI18n();
  return (
    <ul className="space-y-2 leading-6 text-card-foreground">
      {plan.completed.map((item, idx) => (
        <li key={`done-${idx}`} className="flex items-start gap-2.5">
          <CheckSquare state="done" />
          <span className="sr-only">{t.plan.status.done}</span>
          <span className="min-w-0 wrap-anywhere">{item}</span>
        </li>
      ))}
      {plan.next.map((item, idx) => {
        const current = active && idx === 0;
        return (
          <li key={`next-${idx}`} aria-current={current ? "step" : undefined} className={cn("flex items-start gap-2.5", current && "font-medium")}>
            <CheckSquare state={current ? "active" : "pending"} />
            <span className="min-w-0 wrap-anywhere">{item}</span>
          </li>
        );
      })}
    </ul>
  );
}

function PlanBlockers({ blockers }: { readonly blockers: readonly string[] }) {
  const { t } = useI18n();
  return (
    <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-2 space-y-1">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-900 dark:text-amber-300">
        <AlertTriangle className="size-3 shrink-0" />
        <span>{t.plan.blockers}</span>
      </div>
      <ul className="list-disc space-y-0.5 pl-4 text-[11.5px] leading-6 text-amber-900 wrap-anywhere dark:text-amber-300">
        {blockers.map((blocker, idx) => (
          <li key={idx}>{blocker}</li>
        ))}
      </ul>
    </div>
  );
}
