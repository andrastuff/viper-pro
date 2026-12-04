import { cacheHitPercent, type ContextOptimizationState, type ConversationTokenUsage } from "./conversation-usage";

export const tokenUsageCopy = {
  id: {
    title: "Penggunaan token",
    active: "Run aktif",
    latest: "Run terakhir",
    lastContext: "Konteks prompt terakhir",
    compactionLabel: "Compaction",
    compactionIntact: "Konteks utuh (belum dipadatkan)",
    compactionActive: "Aktif",
    compactedMessages: (n: number) => `${n} pesan lama diringkas`,
    compactedTools: (n: number) => `${n} output tool dipadatkan`,
    compactedPill: "Ringkas",
    cacheLast: "Prompt cache (terakhir)",
    cacheRun: "Cache hit run",
    cacheChat: "Cache hit percakapan",
    cacheNotReported: "Tidak dilaporkan",
    cacheReadWrite: (read: string, write: string, total: string) => `Dibaca ${read} · Ditulis ${write} dari ${total}`,
    cacheReadOnly: (read: string, total: string) => `Dibaca ${read} dari ${total} (write tidak dilaporkan)`,
    cacheReadShort: (read: string) => `Dibaca ${read}`,
    inOut: (input: string, output: string) => `In ${input} · Out ${output}`,
    callsCount: (n: number) => `${n} panggilan model`,
    total: "Total percakapan",
    splitAction: "Pindah ke Chat Baru (+ Konteks)",
    newBlankAction: "Chat Baru Kosong",
    format: "id-ID",
    loading: "Memuat penggunaan…",
    unavailable: "Data penggunaan token belum tersedia.",
    incomplete: "Sebagian panggilan model belum melaporkan penggunaan token.",
    coverage: "Data riil laporan provider (mencakup sub-agent).",
  },
  en: {
    title: "Token usage",
    active: "Active run",
    latest: "Latest run",
    lastContext: "Last prompt context",
    compactionLabel: "Compaction",
    compactionIntact: "Full history (not compacted)",
    compactionActive: "Active",
    compactedMessages: (n: number) => `${n} older messages compacted`,
    compactedTools: (n: number) => `${n} tool outputs compacted`,
    compactedPill: "Compacted",
    cacheLast: "Prompt cache (latest)",
    cacheRun: "Run cache hit",
    cacheChat: "Chat cache hit",
    cacheNotReported: "Not reported",
    cacheReadWrite: (read: string, write: string, total: string) => `Read ${read} · Wrote ${write} of ${total}`,
    cacheReadOnly: (read: string, total: string) => `Read ${read} of ${total} (write not reported)`,
    cacheReadShort: (read: string) => `Read ${read}`,
    inOut: (input: string, output: string) => `In ${input} · Out ${output}`,
    callsCount: (n: number) => `${n} model calls`,
    total: "Conversation total",
    splitAction: "Move to New Chat (+ Context)",
    newBlankAction: "New Blank Chat",
    format: "en-US",
    loading: "Loading usage…",
    unavailable: "Token usage is unavailable.",
    incomplete: "Some model calls did not report token usage.",
    coverage: "Provider-reported metrics (includes sub-agents).",
  },
} as const;

export type UsageCopy = typeof tokenUsageCopy[keyof typeof tokenUsageCopy];

export function barToneClass(pct: number): string {
  if (pct >= 85) return "bg-destructive";
  if (pct >= 60) return "bg-amber-500";
  return "bg-emerald-500";
}

export function cacheToneClass(pct: number): string {
  if (pct >= 70) return "text-emerald-600 dark:text-emerald-400";
  if (pct < 30) return "text-amber-600 dark:text-amber-400";
  return "text-foreground";
}

export interface HeaderPillMetrics {
  readonly lastTokens: number;
  readonly windowTokens: number | null;
  readonly pct: number | null;
  readonly cachePct: number | null;
  readonly compacted: boolean;
}

function contextPercentage(tokens: number | null | undefined, windowTokens: number | null | undefined): number | null {
  if (tokens == null || windowTokens == null || windowTokens <= 0) return null;
  return Math.min(100, Math.round((tokens / windowTokens) * 100));
}

function resolveCompactedFlag(context: ContextOptimizationState | null | undefined): boolean {
  if (!context) return false;
  return (context.omittedMessages ?? 0) > 0 || context.intraTurnCount > 0;
}

export function deriveHeaderMetrics(usage: ConversationTokenUsage | null | undefined): HeaderPillMetrics | null {
  if (!usage || !usage.run || !usage.run.lastInput || usage.run.lastInput.tokens == null) return null;
  const { run } = usage;
  const lastTokens = run.lastInput!.tokens!;
  const windowTokens = run.context ? run.context.windowTokens : null;
  const lastCache = cacheHitPercent(run.lastInput!.cacheReadTokens, lastTokens);
  const runCache = cacheHitPercent(run.cacheReadTokens, run.cacheInputTokens);
  return {
    lastTokens,
    windowTokens,
    pct: contextPercentage(lastTokens, windowTokens),
    cachePct: lastCache ?? runCache,
    compacted: resolveCompactedFlag(run.context),
  };
}

function compactionSummary(context: ContextOptimizationState | null | undefined, labels: UsageCopy): string | null {
  if (!context) return null;
  const omitted = context.omittedMessages ?? 0;
  const intra = context.intraTurnCount;
  if (omitted === 0 && intra === 0) return labels.compactionIntact;
  const parts: string[] = [];
  if (omitted > 0) parts.push(labels.compactedMessages(omitted));
  if (intra > 0) parts.push(labels.compactedTools(intra));
  return `${labels.compactionActive} · ${parts.join(" · ")}`;
}

function cacheDetailText(
  read: number | null | undefined,
  write: number | null | undefined,
  total: number | null | undefined,
  format: (n: number | null | undefined) => string,
  labels: UsageCopy,
): string | null {
  if (read == null || total == null) return null;
  return write != null
    ? labels.cacheReadWrite(format(read), format(write), format(total))
    : labels.cacheReadOnly(format(read), format(total));
}

type RunType = NonNullable<ConversationTokenUsage["run"]>;

function aggregateCacheRow(
  totals: ConversationTokenUsage["conversation"] | null | undefined,
  show: boolean,
  formatPct: (n: number) => string,
  format: (n: number | null | undefined) => string,
) {
  if (!show || !totals) return null;
  const pct = cacheHitPercent(totals.cacheReadTokens, totals.cacheInputTokens);
  if (pct == null) return null;
  return { pct, label: formatPct(pct), read: format(totals.cacheReadTokens) };
}

function lastCacheSummary(
  run: RunType | null,
  format: (n: number | null | undefined) => string,
  formatPct: (n: number) => string,
  labels: UsageCopy,
) {
  const lastInput = run ? run.lastInput : null;
  const pct = lastInput ? cacheHitPercent(lastInput.cacheReadTokens, lastInput.tokens) : null;
  const detail = lastInput
    ? cacheDetailText(lastInput.cacheReadTokens, lastInput.cacheWriteTokens, lastInput.tokens, format, labels)
    : null;
  return {
    pct,
    pctLabel: pct != null ? formatPct(pct) : null,
    detail,
    hasTokens: Boolean(lastInput && lastInput.tokens != null),
  };
}

function buildCacheSection(
  usage: ConversationTokenUsage,
  format: (n: number | null | undefined) => string,
  formatPct: (n: number) => string,
  labels: UsageCopy,
) {
  const { run, conversation } = usage;
  const last = lastCacheSummary(run, format, formatPct, labels);
  const runCalls = run ? run.calls : 0;
  const runRow = aggregateCacheRow(run, runCalls > 1 || last.pct == null, formatPct, format);
  const chatRow = aggregateCacheRow(conversation, conversation.calls > runCalls, formatPct, format);
  const hasAny = last.pct != null || runRow != null || chatRow != null;
  return {
    lastPct: last.pct,
    lastPctLabel: last.pctLabel,
    lastDetail: last.detail,
    showLastMissing: !hasAny && last.hasTokens,
    runRow,
    chatRow,
  };
}

function contextRatioLabel(
  lastTokens: number | null | undefined,
  windowTokens: number | null,
  pct: number | null,
  format: (n: number | null | undefined) => string,
): string {
  if (lastTokens != null && windowTokens != null) return `${format(lastTokens)} / ${format(windowTokens)} (${pct}%)`;
  return format(lastTokens);
}

function formatRunInOut(run: RunType | null, format: (n: number | null | undefined) => string, labels: UsageCopy): string | null {
  if (!run || run.inputTokens == null || run.outputTokens == null) return null;
  return labels.inOut(format(run.inputTokens), format(run.outputTokens));
}

export function deriveUsageView(usage: ConversationTokenUsage, labels: UsageCopy) {
  const formatter = new Intl.NumberFormat(labels.format);
  const pctFormatter = new Intl.NumberFormat(labels.format, { maximumFractionDigits: 1 });
  const format = (tokens: number | null | undefined) => (tokens == null ? "—" : formatter.format(tokens));
  const formatPct = (pct: number) => `${pctFormatter.format(pct)}%`;
  const { run, conversation } = usage;
  const lastInput = run ? run.lastInput : null;
  const lastTokens = lastInput ? lastInput.tokens : null;
  const windowTokens = run && run.context ? run.context.windowTokens : null;
  const pct = contextPercentage(lastTokens, windowTokens);

  return {
    model: lastInput ? lastInput.model : null,
    contextValue: contextRatioLabel(lastTokens, windowTokens, pct, format),
    pct,
    compaction: compactionSummary(run ? run.context : null, labels),
    cache: buildCacheSection(usage, format, formatPct, labels),
    runActive: Boolean(run && run.active),
    runTokens: format(run ? run.tokens : null),
    runInOut: formatRunInOut(run, format, labels),
    chatTokens: format(conversation.tokens),
    chatCalls: labels.callsCount(conversation.calls),
    incomplete: conversation.reportedCalls < conversation.calls,
  };
}
