"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Building blocks of the Plugins window: a group (heading, one line of context, optional action) and a plugin card
 * (icon tile, name, status badge, detail, action). Every plugin uses the same card, so the window reads as one
 * list instead of a stack of differently styled sections.
 */
export function PluginGroup({ title, description, action, children, columns = 2 }: {
  readonly title: string; readonly description?: React.ReactNode; readonly action?: React.ReactNode;
  readonly children: React.ReactNode; readonly columns?: 1 | 2;
}) {
  return (
    <section aria-label={title} className="@container space-y-2.5">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold tracking-tight text-foreground">{title}</h3>
          {description ? <p className="mt-1 text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">{description}</p> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      <div className={cn("grid gap-2", columns === 2 && "@2xl:grid-cols-2")}>{children}</div>
    </section>
  );
}

export type PluginTone = "on" | "off" | "warn" | "error" | "brand" | "soon";

const TONES: Readonly<Record<PluginTone, string>> = {
  on: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  off: "bg-muted text-muted-foreground",
  warn: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  error: "bg-destructive/10 text-destructive",
  brand: "bg-[var(--brand-viper)]/10 text-[var(--brand-viper)]",
  soon: "bg-muted text-muted-foreground",
};

export function PluginBadge({ tone, children }: { readonly tone: PluginTone; readonly children: React.ReactNode }) {
  return <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", TONES[tone])}>{children}</span>;
}

/** Actions move below the text when a card is too narrow to show both comfortably. */
export function PluginCard({ icon, name, badge, detail, action, muted = false }: {
  readonly icon: React.ReactNode; readonly name: string; readonly badge?: React.ReactNode; readonly detail?: React.ReactNode;
  readonly action?: React.ReactNode; readonly muted?: boolean;
}) {
  return (
    <div className={cn("h-full min-w-0 rounded-2xl border border-border/70 bg-card p-3 shadow-sm shadow-black/[0.02] transition-colors hover:border-border", muted && "bg-muted/20")}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-[1_1_12rem] items-center gap-3">
          <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted/60 text-foreground [&_svg]:size-5">{icon}</span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="min-w-0 text-sm font-semibold leading-5 text-foreground [overflow-wrap:anywhere]">{name}</span>
              {badge}
            </div>
            {detail ? <p className="mt-1 text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">{detail}</p> : null}
          </div>
        </div>
        {action ? <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5">{action}</div> : null}
      </div>
    </div>
  );
}

/** Placeholder with the card's size while a plugin loads its status. */
export function PluginSkeleton() {
  return <div aria-hidden className="h-16 animate-pulse rounded-xl bg-muted/50" />;
}
