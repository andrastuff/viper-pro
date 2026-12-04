import * as React from "react";
import { cn } from "@/lib/utils";

export type DividerTone = "neutral" | "warning" | "danger";

const TONE: Readonly<Record<DividerTone, { readonly line: string; readonly pill: string; readonly icon: string }>> = {
  neutral: {
    line: "bg-border/70",
    pill: "border-border/80 bg-muted/65 text-muted-foreground dark:bg-muted/45",
    icon: "text-muted-foreground",
  },
  warning: {
    line: "bg-border/70",
    pill: "border-border bg-muted/75 text-foreground shadow-2xs dark:bg-muted/55",
    icon: "text-amber-600 dark:text-amber-400",
  },
  danger: {
    line: "bg-border/70",
    pill: "border-border bg-muted/75 text-foreground shadow-2xs dark:bg-muted/55",
    icon: "text-rose-600 dark:text-rose-400",
  },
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
        {icon ? <span aria-hidden className={cn("flex shrink-0 [&_svg]:size-3", colors.icon)}>{icon}</span> : null}
        <span className="shrink-0">{label}</span>
        {detail ? <span className="hidden truncate font-normal text-muted-foreground sm:inline">· {detail}</span> : null}
      </div>
      <div className={cn("h-px flex-1", colors.line)} />
    </div>
  );
}
