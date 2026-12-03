"use client";

import * as React from "react";
import { AlertTriangle, CheckCircle2, Circle, ListTodo } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { ChatMessage } from "@/lib/chat/types";
import { extractPlan, type PlanData, type PlanStatus } from "@/lib/chat/plan";
import { isLive } from "@/lib/chat/timeline";
import { cn } from "@/lib/utils";

export function PlanChecklist({ message }: { readonly message: ChatMessage }) {
  const plan = React.useMemo(() => extractPlan(message.tools), [message.tools]);
  if (!plan) return null;

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card p-3 shadow-xs text-xs space-y-2.5">
      <PlanHeader plan={plan} status={plan.status === "working" && !isLive(message) ? "unfinished" : plan.status} />
      <PlanItems plan={plan} />
      {plan.blockers.length > 0 ? <PlanBlockers blockers={plan.blockers} /> : null}
    </div>
  );
}

type DisplayPlanStatus = PlanStatus | "unfinished";

function PlanHeader({ plan, status }: { readonly plan: PlanData; readonly status: DisplayPlanStatus }) {
  const { t } = useI18n();
  return (
    <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-2">
      <div className="flex items-center gap-1.5 min-w-0">
        <ListTodo className="size-4 shrink-0 text-[var(--brand-viper)]" />
        <span className="font-semibold text-foreground truncate" title={plan.goal || t.plan.title}>
          {plan.goal || t.plan.title}
        </span>
      </div>
      <PlanStatusChip status={status} />
    </div>
  );
}

function PlanStatusChip({ status }: { readonly status: DisplayPlanStatus }) {
  const { t } = useI18n();
  const label = t.plan.status[status] ?? status;
  return (
    <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums",
      status === "done" && "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
      status === "working" && "bg-[var(--brand-viper)]/10 text-[var(--brand-viper)]",
      status === "blocked" && "bg-amber-500/10 text-amber-600 dark:text-amber-400",
      (status === "planned" || status === "unfinished") && "bg-muted text-muted-foreground")}>
      {label}
    </span>
  );
}

function PlanItems({ plan }: { readonly plan: PlanData }) {
  return (
    <ul className="space-y-1.5">
      {plan.completed.map((item, idx) => (
        <li key={`done-${idx}`} className="flex items-start gap-2 text-muted-foreground">
          <CheckCircle2 className="size-3.5 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
          <span className="line-through">{item}</span>
        </li>
      ))}
      {plan.next.map((item, idx) => (
        <li key={`next-${idx}`} className="flex items-start gap-2 text-foreground/90">
          <Circle className="size-3.5 shrink-0 mt-0.5 text-muted-foreground" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

function PlanBlockers({ blockers }: { readonly blockers: readonly string[] }) {
  const { t } = useI18n();
  return (
    <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-2 space-y-1">
      <div className="flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-400 text-[11px]">
        <AlertTriangle className="size-3 shrink-0" />
        <span>{t.plan.blockers}</span>
      </div>
      <ul className="space-y-0.5 pl-4 list-disc text-amber-800 dark:text-amber-300 text-[11.5px]">
        {blockers.map((blocker, idx) => (
          <li key={idx}>{blocker}</li>
        ))}
      </ul>
    </div>
  );
}
