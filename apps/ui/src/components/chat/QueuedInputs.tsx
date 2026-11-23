"use client";

import { ArrowUp, Clock3, CornerDownRight, Loader2, X } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import { BUSY_STATUSES, type QueuedInput } from "@/lib/chat/types";
import { cn } from "@/lib/utils";

/** Top of the composer while Viper works: what Enter does now (steer or queue). The run clock lives on the process card. */
export function WorkingStrip({ queueOnly }: { readonly queueOnly: boolean }) {
  const { state } = useChat();
  const { t } = useI18n();
  const working = state.status === "running" || state.status === "queued" || state.status === "waiting_for_approval";
  if (!working) return null;
  return (
    <div className="flex items-center gap-2 px-1.5 pb-2 text-xs text-muted-foreground">
      <span aria-hidden className="viper-pulse size-1.5 rounded-full bg-[var(--brand-viper)]" />
      <span className="font-medium text-foreground/80">{t.composer.workingStatus}</span>
      <span className="ml-auto hidden items-center gap-1 sm:flex">
        <kbd className="rounded border border-border bg-muted px-1 font-sans text-[10.5px]">Enter</kbd>
        {queueOnly ? t.composer.queueKeyHint : t.composer.steerKeyHint}
      </span>
    </div>
  );
}

/**
 * Messages typed while Viper works, attached to the composer: "sent" ones the run reads at its next step, and
 * queued ones (host without steering, or a run that ended first) that go out after a completed run.
 */
export function QueuedInputs({ compact = false }: { readonly compact?: boolean }) {
  const { state } = useChat();
  const { t } = useI18n();
  const steering = state.steering ?? [];
  const queued = state.queued ?? [];
  if (steering.length === 0 && queued.length === 0) return null;
  const busy = BUSY_STATUSES.includes(state.status);
  return (
    <div className={cn("mb-2 space-y-1.5", compact && "mb-1.5")}>
      {steering.length > 0 ? (
        <Group label={t.composer.steeringTitle} hint={t.composer.steeringHint} icon={<CornerDownRight className="size-3.5" />}>
          {steering.map((item) => <Row key={item.id} item={item} trailing={<Loader2 aria-hidden className="size-3.5 animate-spin text-muted-foreground" />} />)}
        </Group>
      ) : null}
      {queued.length > 0 ? (
        <Group label={t.composer.queuedTitle} hint={busy ? t.composer.queuedHint : t.composer.queuedHeldHint} icon={<Clock3 className="size-3.5" />}>
          {queued.map((item) => <Row key={item.id} item={item} trailing={<QueuedActions item={item} busy={busy} />} />)}
        </Group>
      ) : null}
    </div>
  );
}

function Group({ label, hint, icon, children }: { readonly label: string; readonly hint: string; readonly icon: React.ReactNode; readonly children: React.ReactNode }) {
  return (
    <section aria-label={label} className="rounded-2xl border border-border bg-muted/50 px-3 py-2">
      <p className="mb-1 flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
        <span aria-hidden>{icon}</span>
        <span className="font-semibold text-foreground/80">{label}</span>
        <span>· {hint}</span>
      </p>
      <ul className="space-y-0.5">{children}</ul>
    </section>
  );
}

function Row({ item, trailing }: { readonly item: QueuedInput; readonly trailing: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2 text-sm">
      <span className="min-w-0 flex-1 whitespace-pre-wrap break-words leading-6 text-foreground/90">{item.text}</span>
      <span className="flex shrink-0 items-center gap-0.5 pt-1">{trailing}</span>
    </li>
  );
}

function QueuedActions({ item, busy }: { readonly item: QueuedInput; readonly busy: boolean }) {
  const { driver } = useChat();
  const { t } = useI18n();
  const button = "flex size-6 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <>
      {busy ? null : (
        <button type="button" onClick={() => { driver.removeQueued(item.id); void driver.steer(item.text); }}
          aria-label={t.composer.sendQueued} title={t.composer.sendQueued} className={button}>
          <ArrowUp className="size-3.5" />
        </button>
      )}
      <button type="button" onClick={() => driver.removeQueued(item.id)} aria-label={t.composer.removeQueued} title={t.composer.removeQueued} className={button}>
        <X className="size-3.5" />
      </button>
    </>
  );
}
