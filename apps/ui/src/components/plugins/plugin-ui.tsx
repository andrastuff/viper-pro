"use client";

import * as React from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Plain, settings-app style building blocks for the Plugins window: a titled group with one bordered list,
 * rows separated by hairlines, a real brand logo, name + one quiet detail line and a status on the right.
 */
export function PluginGroup({ title, description, action, children, className }: {
  readonly title: string;
  readonly description?: string;
  readonly action?: React.ReactNode;
  readonly children: React.ReactNode;
  readonly className?: string;
}) {
  return (
    <section aria-label={title} className={cn("mt-5 first:mt-0", className)}>
      <div className="mb-2 flex items-end justify-between gap-2 px-0.5">
        <div className="min-w-0">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</h3>
          {description ? <p className="mt-0.5 text-[11.5px] leading-4 text-muted-foreground/80">{description}</p> : null}
        </div>
        {action ? <div className="flex shrink-0 items-center gap-1">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** The bordered list that holds the rows of a group. */
export function PluginList({ children }: { readonly children: React.ReactNode }) {
  return <ul className="divide-y divide-border/50 overflow-hidden rounded-xl border border-border/60 bg-background/60 shadow-2xs">{children}</ul>;
}

export type PluginState = "connected" | "attention" | "off" | "soon";

export function PluginRow({ logo, name, detail, state, stateLabel, onClick, label, trailing, disabled }: {
  readonly logo: React.ReactNode;
  readonly name: string;
  readonly detail?: string;
  readonly state: PluginState;
  /** Text next to the status dot ("Terhubung", "Hubungkan", ...). */
  readonly stateLabel: string;
  readonly onClick?: () => void;
  /** Accessible name of the row button (defaults to the plugin name). */
  readonly label?: string;
  /** Replaces the status + chevron on the right (e.g. inline buttons). */
  readonly trailing?: React.ReactNode;
  readonly disabled?: boolean;
}) {
  const content = (
    <>
      <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/50 bg-muted/40 [&>img]:size-5 [&>svg]:size-4">{logo}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium text-foreground">{name}</span>
        {detail ? <span className="block truncate text-[11.5px] text-muted-foreground">{detail}</span> : null}
      </span>
    </>
  );

  const rowClass = "group flex w-full items-center gap-2.5 px-3 py-2.5 text-left";

  if (trailing) {
    return (
      <li className={cn(rowClass, state === "soon" && "opacity-70")}>
        {onClick ? (
          <button
            type="button"
            onClick={onClick}
            disabled={disabled}
            aria-label={label ?? name}
            className="flex min-w-0 flex-1 items-center gap-3 text-left outline-none transition-colors hover:opacity-80 focus-visible:opacity-80 disabled:opacity-60"
          >
            {content}
          </button>
        ) : (
          content
        )}
        {trailing}
      </li>
    );
  }

  const body = (
    <>
      {content}
      <StateLabel state={state} text={stateLabel} />
      {onClick ? <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5" /> : null}
    </>
  );

  if (!onClick) return <li className={cn(rowClass, state === "soon" && "opacity-70")}>{body}</li>;
  return (
    <li>
      <button type="button" onClick={onClick} disabled={disabled} aria-label={label ?? name}
        className={cn(rowClass, "outline-none transition-colors hover:bg-foreground/[0.035] focus-visible:bg-foreground/[0.05] disabled:opacity-60")}>
        {body}
      </button>
    </li>
  );
}

const DOT: Record<PluginState, string> = {
  connected: "bg-emerald-500",
  attention: "bg-amber-500",
  off: "bg-transparent",
  soon: "bg-transparent",
};

export function StateLabel({ state, text }: { readonly state: PluginState; readonly text: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[10.5px] font-medium",
        state === "connected"
          ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
          : state === "attention"
            ? "bg-amber-500/10 text-amber-700 dark:text-amber-400"
            : "bg-muted/70 text-muted-foreground",
      )}
    >
      {state === "connected" || state === "attention" ? <span aria-hidden className={cn("size-1.5 rounded-full", DOT[state])} /> : null}
      {text}
    </span>
  );
}
