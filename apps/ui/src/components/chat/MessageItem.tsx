"use client";
import { SubAgentApprovals } from "./SubAgentApprovals";
import { AssistantMessageMeta, UserMessageShell } from "./branching";
import * as React from "react";
import { Bot, Check, ChevronDown, ChevronUp, Copy, GitFork, Play, TriangleAlert } from "lucide-react";
import { partialLabel, type PartialKind } from "@/lib/chat/partial-label";
import { splitHandoffMessage } from "@/lib/chat/context-handoff";
import { extractUserAttachments } from "@/lib/chat/attachment-display";
import { UserAttachmentList } from "./UserAttachmentView";
import { SendToAgentDialog } from "./SendToAgentDialog";
import { useChat } from "@/lib/chat/use-chat"; import { shownAsCard } from "@/lib/chat/ask-request";
import { standaloneAuth } from "@/lib/auth/session";
import { useSendOptions } from "@/lib/chat/use-send-options";
import type { ChatMessage } from "@/lib/chat/types";
import { isLive } from "@/lib/chat/timeline";
import { ActivityTimeline } from "./ActivityTimeline";
import { SubAgentTimeline } from "./SubAgentTimeline";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { MemorySuggestionCard } from "./MemorySuggestionCard";
import { MessageCharts } from "@/components/charts/MessageCharts";
import { FileChangesSummary } from "./tool-views/FileChangesSummary";
import { DownloadsSummary } from "./tool-views/DownloadsSummary";
import { PlanChecklist } from "./tool-views/PlanChecklist";
import { AssistantContextNotice, isLimitNotice, QuotaLimitAlert } from "./QuotaLimitAlert";
import { extractHandoverData, extractScreenshotData } from "./tool-views/browser/types";
import { BrowserScreenshotView } from "./tool-views/browser/BrowserScreenshotView";
import { BrowserHandoverCard } from "./tool-views/browser/BrowserHandoverCard";
import { ScheduledPromptCard } from "./ScheduledFollowups";
import { parseScheduledPrompt } from "@/lib/chat/followup-text";
function isAutoContinueTrigger(message: ChatMessage, messages: readonly ChatMessage[]): boolean {
  if (message.role !== "user" || message.image || (message.images?.length ?? 0) > 0) return false;
  if (message.text.trim().toLowerCase() !== "lanjut") return false;
  const idx = messages.findIndex((m) => m.id === message.id);
  if (idx <= 0) return false;
  const prev = messages[idx - 1];
  return prev?.role === "assistant" && isLimitNotice(prev.text);
}

export function MessageItem({ message, compact = false, partial }: { readonly message: ChatMessage; readonly compact?: boolean; readonly partial?: PartialKind | undefined }) {
  const { state } = useChat();
  if (isAutoContinueTrigger(message, state.messages)) return null;
  if (message.role === "user" && parseScheduledPrompt(message.text)) return <ScheduledPromptCard message={message} />;
  if (message.role === "user") return <UserMessage message={message} />;
  const renderAnswer = (answer: ChatMessage) => <AssistantMessage message={answer} compact={compact} partial={partial} />;
  return isLive(message) || message.budgetClosing ? renderAnswer(message) : <AssistantContextNotice message={message} renderAnswer={renderAnswer} />;
}
function UserHandoffBadge({ summary }: { readonly summary: string }) {
  const [expanded, setExpanded] = React.useState(false);
  const countMatch = /\((\d+)\s+pesan\b/i.exec(summary);
  const label = countMatch ? `Konteks sesi sebelumnya (${countMatch[1]} pesan)` : "Konteks sesi sebelumnya";

  return (
    <div className="max-w-[85%] rounded-2xl border border-border/70 bg-muted/50 px-3 py-1.5 text-xs text-muted-foreground">
      <div className="flex items-center gap-2">
        <GitFork aria-hidden className="size-3.5 shrink-0 text-[var(--brand-viper)]" />
        <span className="truncate font-medium text-foreground/85">{label}</span>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="ml-auto inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-background hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {expanded ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
          <span>{expanded ? "Tutup" : "Lihat"}</span>
        </button>
      </div>
      {expanded ? (
        <pre className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-xl border border-border/60 bg-background p-2.5 font-mono text-[11px] leading-relaxed text-muted-foreground">
          {summary}
        </pre>
      ) : null}
    </div>
  );
}

function UserMessage({ message }: { readonly message: ChatMessage }) {
  const { handoff, body } = React.useMemo(() => splitHandoffMessage(message.text), [message.text]);
  const { cleanText, attachments } = React.useMemo(() => extractUserAttachments(body), [body]);
  const mediaItems = React.useMemo(() => {
    if (message.images && message.images.length > 0) return message.images;
    if (message.image) return [message.image];
    return attachments.map((att) => ({ data: att.previewUrl, mimeType: att.mimeType, name: att.name }));
  }, [message.images, message.image, attachments]);

  return (
    <UserMessageShell message={message}><div className="flex w-full flex-col items-end gap-1.5">
      <UserAttachmentList items={mediaItems} />
      {handoff ? <UserHandoffBadge summary={handoff} /> : null}
      {cleanText ? (
        <div className="max-w-[85%] whitespace-pre-wrap [overflow-wrap:anywhere] rounded-[20px] rounded-br-md bg-brand-viper/[0.09] px-4 py-3 text-[15px] leading-6 text-foreground">
          {cleanText}
        </div>
      ) : null}
    </div></UserMessageShell>
  );
}

function MessageContent({ message, compact, isLimit }: { readonly message: ChatMessage; readonly compact: boolean; readonly isLimit: boolean }) {
  const { state } = useChat();
  const { locale } = useI18n();
  if (isLimit) return <QuotaLimitAlert message={message} compact={compact} />;
  if (!message.text || shownAsCard(state, message.id)) return null; // the choice card below shows this question
  return (
    <div className={cn("[overflow-wrap:anywhere] text-foreground", compact ? "text-sm leading-6" : "text-[15px] leading-[1.7]")}>
      {message.budgetClosing && <p className="mb-2 text-xs font-medium text-muted-foreground">
        {message.budgetClosing === "step_limit"
          ? (locale === "en" ? "Partial result · Step limit" : "Hasil sementara · Batas langkah")
          : (locale === "en" ? "Partial result · Token budget" : "Hasil sementara · Anggaran token")}
      </p>}
      <MarkdownRenderer content={message.text} />
      {message.streaming ? <span aria-hidden className="ml-0.5 inline-block h-4 w-1.5 translate-y-0.5 motion-safe:animate-pulse rounded-sm bg-foreground/60" /> : null}
    </div>
  );
}

/** The answer stands, but its run did not end cleanly. Budget-closing answers already say so above their text. */
function PartialSign({ kind }: { readonly kind: PartialKind }) {
  const { locale } = useI18n();
  return (
    <span className="ml-1 inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400">
      <TriangleAlert aria-hidden className="size-3.5 shrink-0" />{partialLabel(kind, locale)}
    </span>
  );
}

function MessageActions({ message, isLimit, compact, partial }: { readonly message: ChatMessage; readonly isLimit: boolean; readonly compact: boolean; readonly partial: PartialKind | undefined }) {
  const { t } = useI18n();
  const [sendDialogOpen, setSendDialogOpen] = React.useState(false);
  if (isLimit) return null;
  return (
    <>
      {message.budgetClosing ? null : <ContinueChip message={message} compact={compact} />}
      {!message.streaming && message.text ? (
        <div className="-ml-1.5 flex flex-wrap items-center gap-0.5">
          <CopyButton text={message.text} label={t.message.copy} copiedLabel={t.message.copied} />
          {standaloneAuth() && !compact && <button
            type="button"
            onClick={() => setSendDialogOpen(true)}
            aria-label={t.message.sendToAgent}
            title={t.message.sendToAgent}
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Bot className="size-4" />
          </button>}<AssistantMessageMeta message={message} />
          {partial && !message.budgetClosing && <PartialSign kind={partial} />}
          {sendDialogOpen && <SendToAgentDialog open onClose={() => setSendDialogOpen(false)} initialPrompt={message.text} />}
        </div>
      ) : null}
    </>
  );
}

function AssistantMessage({ message, compact, partial }: { readonly message: ChatMessage; readonly compact: boolean; readonly partial: PartialKind | undefined }) {
  const isLimit = !message.budgetClosing && isLimitNotice(message.text);
  return (
    <div className="group min-w-0 space-y-1.5">
      <PlanChecklist message={message} />
      <ActivityTimeline message={message} compact={compact} />
      <SubAgentTimeline message={message} compact={compact} />
      <MemorySuggestions message={message} />
      <BrowserHandoverSection message={message} />
      <SubAgentApprovals message={message} />
      <BrowserScreenshotsSection message={message} />
      <MessageCharts message={message} />
      <MessageContent message={message} compact={compact} isLimit={isLimit} />
      <FileChangesSummary message={message} />
      <DownloadsSummary message={message} />
      <MessageActions message={message} isLimit={isLimit} compact={compact} partial={partial} />
    </div>
  );
}

function BrowserHandoverSection({ message }: { readonly message: ChatMessage }) {
  const handoverTool = message.tools.findLast((t) => extractHandoverData(t) !== null);
  if (!handoverTool) return null;
  return (
    <div className="pt-1">
      <BrowserHandoverCard tool={handoverTool} />
    </div>
  );
}

function BrowserScreenshotsSection({ message }: { readonly message: ChatMessage }) {
  const screenshotTools = message.tools.filter((t) => extractScreenshotData(t) !== null);
  if (screenshotTools.length === 0) return null;
  return (
    <div className="space-y-2 pt-1">
      {screenshotTools.map((t) => (
        <BrowserScreenshotView key={t.id} tool={t} />
      ))}
    </div>
  );
}
function MemorySuggestions({ message }: { readonly message: ChatMessage }) {
  return message.memorySuggestions?.map(suggestion => <MemorySuggestionCard key={suggestion.id} suggestion={suggestion} />);
}

function ContinueChip({ message, compact }: { readonly message: ChatMessage; readonly compact: boolean }) {
  const { state, driver } = useChat();
  const options = useSendOptions(compact);
  const isLatest = state.messages.findLast((m) => m.role === "assistant")?.id === message.id;
  const isEligible = isLatest && !message.streaming && state.status !== "running" && state.status !== "queued" && /ketik\s+(\*\*)?lanjut(\*\*)?/i.test(message.text);
  if (!isEligible) return null;

  return (
    <div className="pt-1">
      <button
        type="button"
        onClick={() => void driver.send("lanjut", options)}
        className="flex items-center gap-1.5 rounded-full border border-[var(--brand-viper)]/40 bg-[var(--brand-viper)]/10 px-3 py-1 text-xs font-semibold text-[var(--brand-viper)] transition hover:bg-[var(--brand-viper)]/20 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Play className="size-3 fill-current" />
        <span>Lanjutkan</span>
      </button>
    </div>
  );
}

function CopyButton({ text, label, copiedLabel }: { readonly text: string; readonly label: string; readonly copiedLabel: string }) {
  const [copied, setCopied] = React.useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard blocked */ }
  };
  return (
    <button type="button" onClick={() => void copy()} aria-label={copied ? copiedLabel : label} title={copied ? copiedLabel : label}
      className="flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
      {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
    </button>
  );
}
