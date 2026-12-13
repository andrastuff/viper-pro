"use client";

import { GitFork, Loader2, SquarePen } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { publishConversationUsage, type ConversationTokenUsage } from "@/lib/chat/conversation-usage";
import { formatCompactTokens, resolveModelWindow, splitToNewChat } from "@/lib/chat/context-handoff";
import { useModelConfig } from "@/lib/chat/use-model-config";
import {
  barToneClass,
  cacheToneClass,
  deriveHeaderMetrics,
  deriveUsageView,
  tokenUsageCopy,
  type UsageCopy,
} from "@/lib/chat/token-usage-view";
import { BUSY_STATUSES, type ChatDriver, type ChatMessage } from "@/lib/chat/types";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import { startVisiblePoll } from "@/lib/page-visibility";
import { cn } from "@/lib/utils";
import { InfoPopover } from "@/components/ui/info-popover";
import { RunDiagnosisPanel } from "./RunDiagnosis";

const REFRESH_MS = 8_000;
const BUSY_INITIAL_POLL_MS = 2_000;
const BUSY_STEP_POLL_MS = 3_500;
/** Step-triggered loads (one per finished tool/message) are spaced at least this far apart; a trailing load keeps the numbers current. */
const MIN_STEP_LOAD_GAP_MS = 2_000;
/** While the numbers do not move (model still thinking) the poll backs off to this multiple of its base. */
const POLL_BACKOFF_FACTOR = 3;

function usageSignature(usage: ConversationTokenUsage | null): string {
  if (!usage) return "none";
  const { run, conversation } = usage;
  const runSignature = run ? `${run.id ?? ""}:${Number(Boolean(run.active))}:${run.calls ?? 0}:${run.tokens ?? 0}` : ":0:0:0";
  return `${runSignature}:${conversation?.calls ?? 0}`;
}

function countSettledSteps(messages: readonly ChatMessage[]): number {
  let count = 0;
  for (const m of messages) {
    if (m.text) count += 1;
    for (const tool of m.tools) {
      if (tool.status !== "running") count += 1;
    }
  }
  return count;
}

function useUsage(
  driver: ChatDriver,
  conversationId: string,
  busy: boolean,
  stepVersion: number,
  open: boolean,
) {
  const [entry, setEntry] = useState<{ readonly id: string; readonly data: ConversationTokenUsage | null }>();
  const usage = entry?.id === conversationId ? entry.data : undefined;
  const activeRun = Boolean(usage?.run?.active);
  const hasLastInput = Boolean(usage?.run?.lastInput?.tokens != null);
  const lastLoad = useRef<{ readonly id: string; readonly at: number }>({ id: "", at: 0 });
  const lastSignature = useRef("");

  useEffect(() => {
    if (!conversationId || !driver.conversationTokenUsage) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      lastLoad.current = { id: conversationId, at: Date.now() };
      const next = await driver.conversationTokenUsage?.(conversationId).catch(() => null) ?? null;
      if (cancelled) return;
      lastSignature.current = usageSignature(next);
      publishConversationUsage(conversationId, next);
      setEntry({ id: conversationId, data: next });
    };
    const since = lastLoad.current.id === conversationId ? Date.now() - lastLoad.current.at : Number.POSITIVE_INFINITY;
    if (since >= MIN_STEP_LOAD_GAP_MS) void load();
    else timer = setTimeout(() => void load(), MIN_STEP_LOAD_GAP_MS - since);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [driver, conversationId, busy, stepVersion]);

  useEffect(() => {
    const canPoll = Boolean(conversationId && driver.conversationTokenUsage);
    if (!canPoll || (!busy && !(open && activeRun))) return;
    let cancelled = false;
    const delay = busy ? (hasLastInput ? BUSY_STEP_POLL_MS : BUSY_INITIAL_POLL_MS) : REFRESH_MS;
    const poll = async () => {
      lastLoad.current = { id: conversationId, at: Date.now() };
      const next = await driver.conversationTokenUsage?.(conversationId).catch(() => null) ?? null;
      if (cancelled) return;
      const signature = usageSignature(next);
      const changed = signature !== lastSignature.current;
      lastSignature.current = signature;
      publishConversationUsage(conversationId, next);
      setEntry({ id: conversationId, data: next });
      return changed;
    };
    // No timers while the tab is hidden; one refresh when it returns; backoff while the numbers do not move.
    const stop = startVisiblePoll(poll, delay, delay * POLL_BACKOFF_FACTOR);
    return () => { cancelled = true; stop(); };
  }, [driver, conversationId, open, busy, activeRun, hasLastInput]);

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

function PendingHeaderPill({ busy, windowTokens }: { readonly busy: boolean; readonly windowTokens: number }) {
  const windowLabel = formatCompactTokens(windowTokens);
  return (
    <>
      {busy ? (
        <Loader2 className="size-3 shrink-0 animate-spin text-muted-foreground" aria-hidden="true" />
      ) : (
        <span aria-hidden className="hidden sm:block h-1.5 w-7 overflow-hidden rounded-full bg-background/80 ring-1 ring-border/50" />
      )}
      <span className="tabular-nums">{busy ? `0 / ${windowLabel}` : `— / ${windowLabel}`}</span>
    </>
  );
}

function HeaderTrigger({ usage, busy, fallbackWindow }: {
  readonly usage: ConversationTokenUsage | null | undefined;
  readonly busy: boolean;
  readonly fallbackWindow: number;
}) {
  const metrics = deriveHeaderMetrics(usage);
  if (!metrics) return <PendingHeaderPill busy={busy} windowTokens={fallbackWindow} />;
  const { lastTokens, windowTokens, pct, cachePct } = metrics;
  const text = windowTokens != null ? `${formatCompactTokens(lastTokens)} / ${formatCompactTokens(windowTokens)}` : formatCompactTokens(lastTokens);
  return (
    <>
      {pct != null ? (
        <span aria-hidden className="hidden sm:block h-1.5 w-7 overflow-hidden rounded-full bg-background/80 ring-1 ring-border/50">
          <span className={cn("block h-full rounded-full transition-all", barToneClass(pct))} style={{ width: `${Math.max(4, pct)}%` }} />
        </span>
      ) : null}
      <span className="tabular-nums">{text}</span>
      {cachePct != null ? <span className={cn("hidden sm:inline tabular-nums", cacheToneClass(cachePct))}>· {Math.round(cachePct)}% cache</span> : null}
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

function UsageDetails({ usage, labels, canSplit, onSplit, onNewBlank, diagnose, locale }: {
  readonly usage: ConversationTokenUsage;
  readonly labels: UsageCopy;
  readonly canSplit: boolean;
  readonly onSplit: () => void;
  readonly onNewBlank: () => void;
  readonly diagnose?: ChatDriver["runDiagnosis"];
  readonly locale: "id" | "en";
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
        {usage.run && diagnose ? <RunDiagnosisPanel key={usage.run.id} runId={usage.run.id} load={diagnose} locale={locale} /> : null}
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
  const { catalog } = useModelConfig();
  const [open, setOpen] = useState(false);
  const conversationId = state.conversationId;
  const busy = BUSY_STATUSES.includes(state.status);
  const stepVersion = countSettledSteps(state.messages);
  const usage = useUsage(driver, conversationId ?? "", busy, stepVersion, open && Boolean(conversationId));

  if (!conversationId || !driver.conversationTokenUsage) return null;
  const labels = locale === "en" ? tokenUsageCopy.en : tokenUsageCopy.id;
  const fallbackWindow = resolveModelWindow(catalog.current.provider, catalog.current.model, catalog);
  const triggerClass = "h-7.5 w-auto max-w-[60vw] gap-1.5 rounded-full border border-border/70 bg-muted/40 px-2.5 text-[11px] font-medium hover:bg-accent";

  return (
    <InfoPopover
      key={conversationId}
      open={open}
      onOpenChange={setOpen}
      title={labels.title}
      label={labels.title}
      align="end"
      panelClassName="w-80 max-w-[calc(100vw-2rem)]"
      icon={<HeaderTrigger usage={usage} busy={busy} fallbackWindow={fallbackWindow} />}
      triggerClassName={triggerClass}
    >
      <div aria-live="polite">
        {usage ? (
          <UsageDetails
            usage={usage}
            labels={labels}
            diagnose={driver.runDiagnosis}
            locale={locale === "en" ? "en" : "id"}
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
