"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Building blocks of the Plugins window: a group (heading, one line of context, optional action) and a plugin card
 * (icon tile, name, status badge, one-line detail, action). Every plugin uses the same card, so the window reads as one
 * list instead of a stack of differently styled sections.
 */
export function PluginGroup({ title, description, action, children, columns = 2 }: {
  readonly title: string; readonly description?: React.ReactNode; readonly action?: React.ReactNode;
  readonly children: React.ReactNode; readonly columns?: 1 | 2;
}) {
  return (
    <section aria-label={title} className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-foreground">{title}</h3>
          {description ? <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{description}</p> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      <div className={cn("grid gap-2", columns === 2 && "sm:grid-cols-2")}>{children}</div>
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

/** One plugin: icon tile, name + badge, one-line detail, and its action (usually a small outline button). */
export function PluginCard({ icon, name, badge, detail, action, muted = false }: {
  readonly icon: React.ReactNode; readonly name: string; readonly badge?: React.ReactNode; readonly detail?: React.ReactNode;
  readonly action?: React.ReactNode; readonly muted?: boolean;
}) {
  return (
    <div className={cn("flex min-h-16 items-center gap-3 rounded-xl border border-border/70 bg-background p-3", muted && "bg-muted/20 opacity-80")}>
      <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted/60 text-foreground [&_svg]:size-5">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-semibold text-foreground">{name}</span>
          {badge}
        </div>
        {detail ? <p className="truncate text-xs text-muted-foreground">{detail}</p> : null}
      </div>
      {action ? <div className="flex shrink-0 items-center gap-1.5">{action}</div> : null}
    </div>
  );
}

/** Placeholder with the card's size while a plugin loads its status. */
export function PluginSkeleton() {
  return <div aria-hidden className="h-16 animate-pulse rounded-xl bg-muted/50" />;
}
