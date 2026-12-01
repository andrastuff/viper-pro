"use client";

import * as React from "react";
import { Check, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { PluginBadge, PluginCard, type PluginTone } from "./plugin-ui";

/** Shared pieces of the Model Bridge dialogs (Claude Pro, Antigravity, ChatGPT): status card, model rows, quiet notes. */
export type BridgeTone = "ok" | "warn" | "brand" | "idle";

const BADGE_TONES: Record<BridgeTone, PluginTone> = { ok: "on", warn: "warn", brand: "brand", idle: "off" };

export function BridgeBadge({ tone, children }: { readonly tone: BridgeTone; readonly children: React.ReactNode }) {
  return <PluginBadge tone={BADGE_TONES[tone]}>{children}</PluginBadge>;
}

/** Plugins window card (shared PluginCard): icon, name, status badge, one-line detail, outline action. */
export function BridgeCard({ icon, name, badge, detail, action, ariaLabel, onOpen }: {
  readonly icon: React.ReactNode; readonly name: string; readonly badge: { readonly text: string; readonly tone: BridgeTone };
  readonly detail: string; readonly action: string; readonly ariaLabel: string; readonly onOpen: () => void;
}) {
  return (
    <PluginCard icon={icon} name={name} badge={<BridgeBadge tone={badge.tone}>{badge.text}</BridgeBadge>} detail={detail}
      action={<Button type="button" size="sm" variant="outline" onClick={onOpen} aria-label={ariaLabel}><Settings2 className="size-3.5" />{action}</Button>} />
  );
}

export function ActiveInChat({ label }: { readonly label: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
      <Check className="size-3.5" /> {label}
    </span>
  );
}

/** One model in a bridge's model list; `extra` holds badges such as quota. */
export function BridgeModelRow({ name, description, badge, extra, activeLabel }: {
  readonly name: string; readonly description?: string | undefined; readonly badge?: string | undefined;
  readonly extra?: React.ReactNode; readonly activeLabel?: string | undefined;
}) {
  return (
    <li className="flex items-center justify-between gap-3 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[13px] font-medium text-foreground">{name}</span>
          {badge ? <BridgeBadge tone="brand">{badge}</BridgeBadge> : null}
          {extra}
        </div>
        {description ? <p className="mt-0.5 truncate text-xs text-muted-foreground">{description}</p> : null}
      </div>
      {activeLabel ? <ActiveInChat label={activeLabel} /> : null}
    </li>
  );
}

/** Scrollable list wrapper for BridgeModelRow items, divided by thin rules. */
export function BridgeModelList({ children }: { readonly children: React.ReactNode }) {
  return <ul className="max-h-72 divide-y divide-border/60 overflow-y-auto rounded-lg border border-border/70">{children}</ul>;
}

/** Neutral or warning note (not a result): unofficial-integration warning, "not connected yet", API key in use. */
export function BridgeNote({ tone = "neutral", icon, title, children, action }: {
  readonly tone?: "neutral" | "warn"; readonly icon?: React.ReactNode; readonly title?: React.ReactNode;
  readonly children?: React.ReactNode; readonly action?: React.ReactNode;
}) {
  return (
    <div className={cn("flex items-start gap-2 rounded-lg border px-3 py-2 text-[13px]",
      tone === "warn" ? "border-amber-500/30 bg-amber-500/5 text-amber-800 dark:text-amber-300" : "border-border/70 bg-muted/30 text-foreground")}>
      {icon ? <span className="mt-0.5 shrink-0 [&_svg]:size-4">{icon}</span> : null}
      <div className="min-w-0 flex-1">
        {title ? <div className="font-medium">{title}</div> : null}
        {children ? <p className={cn("text-xs leading-5", title ? "mt-0.5 opacity-90" : "")}>{children}</p> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

/** Title + explanation for one step/option inside a FormGroup. */
export function StepHeading({ title, children }: { readonly title: React.ReactNode; readonly children?: React.ReactNode }) {
  return (
    <div>
      <div className="text-[13px] font-medium text-foreground">{title}</div>
      {children ? <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{children}</p> : null}
    </div>
  );
}
