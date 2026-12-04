"use client";

import { ChartNoAxesColumnIncreasing, GitFork, SquarePen } from "lucide-react";
import { useEffect, useState } from "react";
import { publishConversationUsage, type ConversationTokenUsage } from "@/lib/chat/conversation-usage";
import { formatCompactTokens, splitToNewChat } from "@/lib/chat/context-handoff";
import {
  barToneClass,
  cacheToneClass,
  deriveHeaderMetrics,
  deriveUsageView,
  tokenUsageCopy,
  type UsageCopy,
} from "@/lib/chat/token-usage-view";
import { BUSY_STATUSES, type ChatDriver } from "@/lib/chat/types";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { InfoPopover } from "@/components/ui/info-popover";

const REFRESH_MS = 8_000;

function useUsage(driver: ChatDriver, conversationId: string, busy: boolean, messageCount: number, open: boolean) {
  const [entry, setEntry] = useState<{ readonly id: string; readonly data: ConversationTokenUsage | null }>();
  const usage = entry?.id === conversationId ? entry.data : undefined;
  const activeRun = Boolean(usage?.run?.active);

  useEffect(() => {
    if (!conversationId || !driver.conversationTokenUsage) return;
    let cancelled = false;
    const load = async () => {
      const next = await driver.conversationTokenUsage?.(conversationId).catch(() => null) ?? null;
      if (cancelled) return;
      publishConversationUsage(conversationId, next);
      setEntry({ id: conversationId, data: next });
    };
    void load();
    return () => { cancelled = true; };
  }, [driver, conversationId, busy, messageCount]);

  useEffect(() => {
    if (!open || !conversationId || !driver.conversationTokenUsage || (!busy && !activeRun)) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      const next = await driver.conversationTokenUsage?.(conversationId).catch(() => null) ?? null;
      if (cancelled) return;
      publishConversationUsage(conversationId, next);
      setEntry({ id: conversationId, data: next });
      if (busy || next?.run?.active) timer = setTimeout(poll, REFRESH_MS);
    };
    timer = setTimeout(poll, REFRESH_MS);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [driver, conversationId, open, busy, activeRun]);

  return usage;
}

function UsageRow({ label, value, detail, valueClassName, emphasized }: {
  readonly label: string;
  readonly value: string;
  readonly detail?: string | null;
  readonly valueClassName?: string;
  readonly emphasized?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <dt className="min-w-0">
        <span>{label}</span>
        {detail ? <span className="block truncate text-[11px] text-muted-foreground/90" title={detail}>{detail}</span> : null}
      </dt>
      <dd className={cn("shrink-0 tabular-nums text-foreground", emphasized && "font-semibold", valueClassName)}>{value}</dd>
    </div>
  );
}

function HeaderTrigger({ usage, labels }: { readonly usage: ConversationTokenUsage | null | undefined; readonly labels: UsageCopy }) {
  const metrics = deriveHeaderMetrics(usage);
  if (!metrics) return <ChartNoAxesColumnIncreasing className="size-[17px]" aria-hidden="true" />;
  const { lastTokens, windowTokens, pct, cachePct, compacted } = metrics;
  const text = windowTokens != null ? `${formatCompactTokens(lastTokens)} / ${formatCompactTokens(windowTokens)}` : formatCompactTokens(lastTokens);
  return (
    <>
      {pct != null ? (
        <span aria-hidden className="hidden sm:block h-1.5 w-7 overflow-hidden rounded-full bg-background/80 ring-1 ring-border/50">
          <span className={cn("block h-full rounded-full transition-all", barToneClass(pct))} style={{ width: `${Math.max(4, pct)}%` }} />
        </span>
      ) : (
        <ChartNoAxesColumnIncreasing className="size-3.5 shrink-0" aria-hidden="true" />
      )}
      <span className="tabular-nums">{text}</span>
      {cachePct != null ? <span className={cn("hidden sm:inline tabular-nums", cacheToneClass(cachePct))}>· {Math.round(cachePct)}% cache</span> : null}
      {compacted ? <span className="hidden md:inline rounded bg-background/80 px-1 py-0.5 text-[10px] text-foreground/80 ring-1 ring-border/50">{labels.compactedPill}</span> : null}
    </>
  );
}

function CacheRows({ cache, labels }: { readonly cache: ReturnType<typeof deriveUsageView>["cache"]; readonly labels: UsageCopy }) {
  return (
    <>
      {cache.lastPct != null && cache.lastPctLabel ? (
        <UsageRow label={labels.cacheLast} value={cache.lastPctLabel} valueClassName={cn("font-semibold", cacheToneClass(cache.lastPct))} detail={cache.lastDetail} />
      ) : cache.showLastMissing ? (
        <UsageRow label={labels.cacheLast} value={labels.cacheNotReported} />
      ) : null}
      {cache.runRow ? (
        <UsageRow label={labels.cacheRun} value={cache.runRow.label} valueClassName={cacheToneClass(cache.runRow.pct)} detail={labels.cacheReadShort(cache.runRow.read)} />
      ) : null}
      {cache.chatRow ? (
        <UsageRow label={labels.cacheChat} value={cache.chatRow.label} valueClassName={cacheToneClass(cache.chatRow.pct)} detail={labels.cacheReadShort(cache.chatRow.read)} />
      ) : null}
    </>
  );
}

function UsageDetails({ usage, labels, canSplit, onSplit, onNewBlank }: {
  readonly usage: ConversationTokenUsage;
  readonly labels: UsageCopy;
  readonly canSplit: boolean;
  readonly onSplit: () => void;
  readonly onNewBlank: () => void;
}) {
  const view = deriveUsageView(usage, labels);
  return (
    <>
      {view.model ? <p className="mb-1.5 truncate text-[11px] font-medium text-foreground/80" title={view.model}>{view.model}</p> : null}
      <dl className="divide-y divide-border/60">
        <div className="pb-1.5">
          <UsageRow label={labels.lastContext} value={view.contextValue} emphasized />
          {view.pct != null ? (
            <div aria-hidden className="mb-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div className={cn("h-full rounded-full transition-all", barToneClass(view.pct))} style={{ width: `${Math.max(2, view.pct)}%` }} />
            </div>
          ) : null}
          {view.compaction ? <p className="text-[11px] text-muted-foreground">{labels.compactionLabel}: {view.compaction}</p> : null}
        </div>
        <CacheRows cache={view.cache} labels={labels} />
        <UsageRow label={view.runActive ? labels.active : labels.latest} value={view.runTokens} detail={view.runInOut} emphasized />
        <UsageRow label={labels.total} value={view.chatTokens} detail={view.chatCalls} />
      </dl>
      <div className="mt-2.5 flex flex-col gap-1.5">
        <button type="button" disabled={!canSplit} onClick={onSplit}
          className="flex w-full items-center gap-2 rounded-xl bg-foreground px-3 py-1.5 text-left text-[11px] font-medium text-background transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40">
          <GitFork className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{labels.splitAction}</span>
        </button>
        <button type="button" onClick={onNewBlank}
          className="flex w-full items-center gap-2 rounded-xl border border-border bg-background px-3 py-1.5 text-left text-[11px] font-medium text-foreground hover:bg-accent">
          <SquarePen className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{labels.newBlankAction}</span>
        </button>
      </div>
      <p className="mt-2 text-[11px] leading-normal">{view.incomplete ? labels.incomplete : labels.coverage}</p>
    </>
  );
}

export function TokenUsageMenu() {
  const { state, driver } = useChat();
  const { locale } = useI18n();
  const [open, setOpen] = useState(false);
  const conversationId = state.conversationId;
  const busy = BUSY_STATUSES.includes(state.status);
  const usage = useUsage(driver, conversationId ?? "", busy, state.messages.length, open && Boolean(conversationId));

  if (!conversationId || !driver.conversationTokenUsage) return null;
  const labels = locale === "en" ? tokenUsageCopy.en : tokenUsageCopy.id;
  const triggerClass = deriveHeaderMetrics(usage)
    ? "h-7.5 w-auto max-w-[60vw] gap-1.5 rounded-full border border-border/70 bg-muted/40 px-2.5 text-[11px] font-medium hover:bg-accent"
    : "h-8 w-8 rounded-lg";

  return (
    <InfoPopover
      key={conversationId}
      open={open}
      onOpenChange={setOpen}
      title={labels.title}
      label={labels.title}
      align="end"
      panelClassName="w-80 max-w-[calc(100vw-2rem)]"
      icon={<HeaderTrigger usage={usage} labels={labels} />}
      triggerClassName={triggerClass}
    >
      <div aria-live="polite">
        {usage ? (
          <UsageDetails
            usage={usage}
            labels={labels}
            canSplit={state.messages.length > 0}
            onSplit={() => { setOpen(false); splitToNewChat({ conversationId, messages: state.messages }); }}
            onNewBlank={() => { setOpen(false); window.dispatchEvent(new CustomEvent("viper:new-chat")); }}
          />
        ) : (
          <p>{usage === undefined ? labels.loading : labels.unavailable}</p>
        )}
      </div>
    </InfoPopover>
  );
}
