import * as React from "react";
import { cn } from "@/lib/utils";

export type DividerTone = "neutral" | "warning" | "danger";

const TONE: Readonly<Record<DividerTone, { readonly line: string; readonly pill: string }>> = {
  neutral: { line: "bg-border/60", pill: "border-border/60 bg-muted/20 text-muted-foreground" },
  warning: { line: "bg-amber-500/25", pill: "border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-400" },
  danger: { line: "bg-destructive/20", pill: "border-destructive/25 bg-destructive/5 text-destructive" },
};

/**
 * The one inline status marker of the chat: a hairline with a small centred label (continued, stopped, reconnecting,
 * model limit). Informational only, no actions: the next message or the composer is how the user acts.
 */
export function ChatDivider({ label, detail, icon, tone = "neutral", role, className }: {
  readonly label: string;
  /** Shown after the label on wide screens and in full as the tooltip. */
  readonly detail?: string;
  readonly icon?: React.ReactNode;
  readonly tone?: DividerTone;
  readonly role?: "status" | "alert";
  readonly className?: string;
}) {
  const colors = TONE[tone];
  return (
    <div role={role} aria-hidden={role ? undefined : true} title={detail ? `${label}: ${detail}` : undefined}
      className={cn("my-2 flex select-none items-center gap-2.5 text-[11px]", className)}>
      <div className={cn("h-px flex-1", colors.line)} />
      <div className={cn("flex min-w-0 max-w-[85%] items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-medium", colors.pill)}>
        {icon ? <span aria-hidden className="flex shrink-0 [&_svg]:size-3">{icon}</span> : null}
        <span className="shrink-0">{label}</span>
        {detail ? <span className="hidden truncate font-normal opacity-80 sm:inline">· {detail}</span> : null}
      </div>
      <div className={cn("h-px flex-1", colors.line)} />
    </div>
  );
}
