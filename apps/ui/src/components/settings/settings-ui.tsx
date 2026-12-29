"use client";

import * as React from "react";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import type { Failure } from "@/lib/auth/pro-auth";
import type { AccountLabels } from "@/lib/auth/account-labels";
import { cn } from "@/lib/utils";

/** One settings card: icon tile, title, description, content, optional footer bar with actions. */
export function SettingsCard({ id, icon, title, info, description, children, footer, tone = "default" }: {
  readonly id: string;
  readonly icon: React.ReactNode;
  readonly title: string;
  readonly info?: React.ReactNode;
  readonly description?: string;
  readonly children: React.ReactNode;
  readonly footer?: React.ReactNode;
  readonly tone?: "default" | "warning";
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="@container/settings min-w-0 scroll-mt-24 rounded-2xl border border-border bg-card">
      <div className="flex items-start gap-3 px-3 pt-4 @md/settings:px-6 @md/settings:pt-6">
        <span aria-hidden className={cn("flex size-9 shrink-0 items-center justify-center rounded-xl ring-1 [&_svg]:size-[18px]",
          tone === "warning" ? "bg-amber-500/10 text-amber-600 ring-amber-500/20 dark:text-amber-400" : "bg-[var(--brand-viper)]/10 text-[var(--brand-viper)] ring-[var(--brand-viper)]/20")}>
          {icon}
        </span>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <h2 id={`${id}-title`} className="text-base font-semibold leading-6 tracking-tight">{title}</h2>
            {info}
          </div>
          {description ? <p className="mt-0.5 text-sm leading-5 text-muted-foreground">{description}</p> : null}
        </div>
      </div>
      <div className="px-3 py-4 @md/settings:px-6 @md/settings:py-5">{children}</div>
      {footer ? <div className="flex flex-wrap items-center justify-end gap-3 rounded-b-2xl border-t border-border/70 bg-muted/30 px-3 py-3 @md/settings:px-6">{footer}</div> : null}
    </section>
  );
}

export type Status = { readonly kind: "idle" } | { readonly kind: "busy" } | { readonly kind: "ok"; readonly text: string } | { readonly kind: "error"; readonly text: string };
export const IDLE: Status = { kind: "idle" };

/** Inline result next to the action button; success fades after a few seconds. */
export function StatusText({ status }: { readonly status: Status }) {
  if (status.kind === "ok") {
    return <span role="status" className="mr-auto inline-flex items-center gap-1.5 text-sm text-emerald-600 dark:text-emerald-400"><CheckCircle2 className="size-4" />{status.text}</span>;
  }
  if (status.kind === "error") {
    return <span role="alert" className="mr-auto inline-flex items-start gap-1.5 text-sm text-destructive"><AlertCircle className="mt-0.5 size-4 shrink-0" />{status.text}</span>;
  }
  return null;
}

export function BusyLabel({ busy, idle, working }: { readonly busy: boolean; readonly idle: string; readonly working: string }) {
  return busy ? <><Loader2 className="size-4 animate-spin" />{working}</> : <>{idle}</>;
}

/** Clears an "ok" status after a moment so the footer returns to rest. */
export function useStatus(): [Status, (status: Status) => void] {
  const [status, setStatus] = React.useState<Status>(IDLE);
  React.useEffect(() => {
    if (status.kind !== "ok") return;
    const timer = setTimeout(() => setStatus(IDLE), 4000);
    return () => clearTimeout(timer);
  }, [status]);
  return [status, setStatus];
}

/** Readable message for a failed account API call. */
export function failureText(failure: Failure, l: AccountLabels): string {
  switch (failure.code) {
    case "WRONG_PASSWORD": return l.wrongPassword;
    case "SESSION_REQUIRED": return l.sessionRequired;
    case "TOO_MANY_ATTEMPTS": return l.tooMany;
    case "AUTHENTICATION_REQUIRED": case "HTTP_401": return l.loadFailed;
    default: return failure.message || l.genericError;
  }
}

/** Read-only value row (label left, value right). */
export function InfoRow({ label, children }: { readonly label: string; readonly children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-border/60 py-3 text-sm first:pt-0 last:border-b-0 last:pb-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0 truncate text-right font-medium">{children}</span>
    </div>
  );
}

export function Pill({ tone, children }: { readonly tone: "good" | "warn" | "muted"; readonly children: React.ReactNode }) {
  const tones = {
    good: "bg-emerald-500/10 text-emerald-700 ring-emerald-500/20 dark:text-emerald-400",
    warn: "bg-amber-500/10 text-amber-700 ring-amber-500/20 dark:text-amber-400",
    muted: "bg-muted text-muted-foreground ring-border",
  } as const;
  return <span className={cn("inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ring-1", tones[tone])}>{children}</span>;
}

export const selectClass = cn(
  "h-11 w-full rounded-xl border border-input/80 bg-background/60 px-3 text-sm outline-none transition-all shadow-2xs",
  "hover:border-input focus:border-[var(--brand-viper)] focus:ring-4 focus:ring-[var(--brand-viper)]/15 disabled:opacity-60",
);

export function formatDate(value: string | null, locale: string): string {
  if (!value) return "";
  return new Intl.DateTimeFormat(locale === "id" ? "id-ID" : "en-US", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}
