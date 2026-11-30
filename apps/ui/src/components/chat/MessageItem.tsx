"use client";

import { SubAgentApprovals } from "./SubAgentApprovals";
import { SubAgentActivity } from "./SubAgentActivity";
import * as React from "react";
import { Bot, Check, ChevronDown, ChevronUp, Copy, Download, Eye, FileImage, FileSpreadsheet, FileText, GitFork, Maximize2, Play } from "lucide-react";
import { openRightPreview } from "@/lib/chat/preview-event";
import { splitHandoffMessage } from "@/lib/chat/context-handoff";
import { extractUserAttachments } from "@/lib/chat/attachment-display";
import { saveBlob } from "@/lib/viper/download";
import { ArtifactLightbox } from "./tool-views/artifacts/ArtifactLightbox";
import { SendToAgentDialog } from "./SendToAgentDialog";
import { ViperBadge } from "@/components/ui/viper-icon";
import { useChat } from "@/lib/chat/use-chat";
import { standaloneAuth } from "@/lib/auth/session";
import { useSendOptions } from "@/lib/chat/use-send-options";
import type { ChatMessage } from "@/lib/chat/types";
import { ActivityTimeline } from "./ActivityTimeline";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { MemorySuggestionCard } from "./MemorySuggestionCard";
import { MessageCharts } from "@/components/charts/MessageCharts";
import { FileChangesSummary } from "./tool-views/FileChangesSummary";
import { DownloadsSummary } from "./tool-views/DownloadsSummary";
import { PlanChecklist } from "./tool-views/PlanChecklist";
import { isLimitNotice, QuotaLimitAlert } from "./QuotaLimitAlert";
import { extractHandoverData, extractScreenshotData } from "./tool-views/browser/types";
import { BrowserScreenshotView } from "./tool-views/browser/BrowserScreenshotView";
import { BrowserHandoverCard } from "./tool-views/browser/BrowserHandoverCard";
import { ScheduledPromptCard } from "./ScheduledFollowups";
import { parseScheduledPrompt } from "@/lib/chat/followup-text";

function isAutoContinueTrigger(message: ChatMessage, messages: readonly ChatMessage[]): boolean {
  if (message.role !== "user" || message.image) return false;
  if (message.text.trim().toLowerCase() !== "lanjut") return false;
  const idx = messages.findIndex((m) => m.id === message.id);
  if (idx <= 0) return false;
  const prev = messages[idx - 1];
  return prev?.role === "assistant" && isLimitNotice(prev.text);
}

export function MessageItem({ message, compact = false }: { readonly message: ChatMessage; readonly compact?: boolean }) {
  const { state } = useChat();
  if (isAutoContinueTrigger(message, state.messages)) return null;
  if (message.role === "user" && parseScheduledPrompt(message.text)) return <ScheduledPromptCard message={message} compact={compact} />;
  return message.role === "user" ? <UserMessage message={message} /> : <AssistantMessage message={message} compact={compact} />;
}

function triggerAttachmentDownload(src: string, name: string) {
  void fetch(src)
    .then((res) => (res.ok ? res.blob() : Promise.reject(new Error("Download failed"))))
    .then((blob) => saveBlob(blob, name))
    .catch(() => {
      const link = document.createElement("a");
      link.href = src;
      link.download = name;
      link.rel = "noopener";
      link.click();
    });
}

function UserDocumentAttachment({ name, src, mimeType }: { readonly name: string; readonly src: string; readonly mimeType?: string }) {
  const [lightboxOpen, setLightboxOpen] = React.useState(false);
  const isXls = /\.(xlsx?|csv|tsv)$/i.test(name);
  const item = {
    toolId: "user-attachment",
    name,
    path: name,
    mime: mimeType || (isXls ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "application/octet-stream"),
    bytes: 0,
    downloadUrl: src,
  };

  return (
    <>
      <div className="inline-flex max-w-sm items-center gap-2.5 rounded-2xl border border-border/80 bg-muted/60 p-2 pr-3 text-xs font-medium text-foreground shadow-xs">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-background shadow-xs ring-1 ring-border/60">
          {isXls ? <FileSpreadsheet className="size-4 text-emerald-500" /> : <FileText className="size-4 text-[var(--brand-viper)]" />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-foreground">{name}</p>
          <p className="text-[11px] text-muted-foreground">{isXls ? "Spreadsheet" : "Dokumen"}</p>
        </div>
        <button
          type="button"
          onClick={() => openRightPreview({ name, url: src, mime: mimeType })}
          className="flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-accent hover:text-[var(--brand-viper)]"
          title="Lihat pratinjau dokumen di panel kanan"
        >
          <Eye className="size-3 text-muted-foreground" />
          <span>Lihat</span>
        </button>
        <a
          href={src}
          download={name}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={name}
          title={`Unduh ${name}`}
          className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <Download className="size-3.5" />
        </a>
      </div>
      {lightboxOpen ? (
        <ArtifactLightbox item={item} blobUrl={src} onClose={() => setLightboxOpen(false)} onDownload={() => triggerAttachmentDownload(src, name)} />
      ) : null}
    </>
  );
}

function attachmentSrc(image: NonNullable<ChatMessage["image"]>): string {
  const raw = image.data;
  return /^(?:data:|blob:|https?:|\/)/.test(raw) ? raw : `data:${image.mimeType};base64,${raw}`;
}

function ImageAttachmentButton({ src, name, mime, onFail }: {
  readonly src: string; readonly name: string; readonly mime: string; readonly onFail: () => void;
}) {
  const [lightboxOpen, setLightboxOpen] = React.useState(false);
  return (
    <>
      <button type="button" onClick={() => setLightboxOpen(true)} aria-label={`Lihat gambar ${name}`} title={`Klik untuk perbesar ${name}`}
        className="group/thumb relative overflow-hidden rounded-2xl border border-border/70 bg-muted shadow-xs max-w-xs max-h-72 cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={name} onError={onFail} className="h-auto w-auto max-h-72 object-contain transition-transform duration-150 group-hover/thumb:scale-[1.02]" />
        <span aria-hidden className="pointer-events-none absolute right-2 bottom-2 flex items-center gap-1 rounded-full bg-black/65 px-2 py-1 text-[11px] font-medium text-white opacity-0 shadow-sm backdrop-blur-xs transition-opacity group-hover/thumb:opacity-100 group-focus-visible/thumb:opacity-100">
          <Maximize2 className="size-3" /><span>Lihat</span>
        </span>
      </button>
      {lightboxOpen ? (
        <ArtifactLightbox item={{ toolId: "user-attachment", name, path: name, mime: mime || "image/png", bytes: 0, downloadUrl: src }}
          blobUrl={src} onClose={() => setLightboxOpen(false)} onDownload={() => triggerAttachmentDownload(src, name)} />
      ) : null}
    </>
  );
}

function UserAttachment({ image }: { readonly image: NonNullable<ChatMessage["image"]> }) {
  const [failed, setFailed] = React.useState(false);
  const isVideo = image.mimeType.startsWith("video/") || /\.(mp4|webm|mov|mkv|avi)$/i.test(image.name || "");
  const src = attachmentSrc(image);
  const name = image.name || (isVideo ? "video.mp4" : "lampiran.png");

  if (failed) {
    return (
      <div className="inline-flex max-w-xs items-center gap-1.5 rounded-xl border border-border/70 bg-muted/60 px-2.5 py-1.5 text-xs text-muted-foreground">
        <FileImage className="size-3.5 shrink-0" />
        <span className="truncate">{name}</span>
      </div>
    );
  }
  if (isVideo) {
    return (
      <div className="overflow-hidden rounded-2xl border border-border/70 bg-black shadow-xs max-w-sm max-h-80">
        <video controls src={src} onError={() => setFailed(true)} className="h-auto w-full max-h-80 object-contain" />
      </div>
    );
  }

  if (!image.mimeType.startsWith("image/")) {
    return <UserDocumentAttachment name={name} src={src} mimeType={image.mimeType} />;
  }
  return <ImageAttachmentButton src={src} name={name} mime={image.mimeType} onFail={() => setFailed(true)} />;
}

function UserHandoffBadge({ summary }: { readonly summary: string }) {
  const { locale } = useI18n();
  const isEn = locale === "en";
  const [expanded, setExpanded] = React.useState(false);
  const countMatch = /\((\d+)\s+pesan\b/i.exec(summary);
  const label = isEn
    ? (countMatch ? `Previous session context (${countMatch[1]} messages)` : "Previous session context")
    : (countMatch ? `Konteks sesi sebelumnya (${countMatch[1]} pesan)` : "Konteks sesi sebelumnya");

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
          <span>{expanded ? (isEn ? "Close" : "Tutup") : (isEn ? "View" : "Lihat")}</span>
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
    if (message.images?.length) return [...message.images];
    if (message.image) return [message.image];
    return attachments.map((att) => ({ data: att.previewUrl, mimeType: att.mimeType, name: att.name }));
  }, [message.image, attachments]);

  return (
    <div className="flex flex-col items-end gap-1.5">
      {mediaItems.map((item, idx) => (
        <UserAttachment key={`${item.name ?? "att"}-${idx}`} image={item} />
      ))}
      {handoff ? <UserHandoffBadge summary={handoff} /> : null}
      {cleanText ? (
        <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-[22px] rounded-br-md brand-gradient gloss px-4 py-2.5 text-[15px] leading-6 text-white">
          {cleanText}
        </div>
      ) : null}
    </div>
  );
}

const FALLBACK_MARKER_RE = /^<!--viper:fallback:([^>]+)-->\n?/;

function parseFallbackMarker(text: string): { readonly fallbackModel: string | null; readonly cleanText: string } {
  const match = FALLBACK_MARKER_RE.exec(text);
  if (!match) return { fallbackModel: null, cleanText: text };
  const raw = match[1] ?? "";
  const colonIdx = raw.indexOf(":");
  const model = colonIdx >= 0 ? raw.slice(colonIdx + 1) : raw;
  return { fallbackModel: model || null, cleanText: text.slice(match[0].length) };
}

function FallbackBadge({ model }: { readonly model: string }) {
  const { locale } = useI18n();
  const isEn = locale === "en";
  return (
    <span
      title={isEn
        ? `Primary model reached its rate limit; answered using fallback model ${model}`
        : `Model utama mencapai batas kuota; dijawab menggunakan model cadangan ${model}`}
      className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10.5px] font-medium text-amber-700 dark:text-amber-300"
    >
      <span>↩</span>
      <span>{isEn ? "Fallback:" : "Cadangan:"} {model}</span>
    </span>
  );
}

function MessageContent({ message, compact, isLimit }: { readonly message: ChatMessage; readonly compact: boolean; readonly isLimit: boolean }) {
  if (isLimit) return <QuotaLimitAlert message={message} compact={compact} />;
  if (!message.text) return null;
  const { fallbackModel, cleanText } = parseFallbackMarker(message.text);
  return (
    <div className={cn("break-words text-foreground", compact ? "text-sm leading-6" : "text-[15px] leading-7")}>
      {fallbackModel ? <div className="mb-1.5"><FallbackBadge model={fallbackModel} /></div> : null}
      <MarkdownRenderer content={cleanText} />
      {message.streaming ? <span aria-hidden className="ml-0.5 inline-block h-4 w-1.5 translate-y-0.5 animate-pulse rounded-sm bg-foreground/60" /> : null}
    </div>
  );
}

function MessageActions({ message, isLimit, compact }: { readonly message: ChatMessage; readonly isLimit: boolean; readonly compact: boolean }) {
  const { t } = useI18n();
  const [sendDialogOpen, setSendDialogOpen] = React.useState(false);
  if (isLimit) return null;
  return (
    <>
      <ContinueChip message={message} compact={compact} />
      {!message.streaming && message.text ? (
        <div className="flex items-center gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
          <CopyButton text={message.text} label={t.message.copy} copiedLabel={t.message.copied} />
          {standaloneAuth() && !compact && <button
            type="button"
            onClick={() => setSendDialogOpen(true)}
            aria-label={t.message.sendToAgent}
            title={t.message.sendToAgent}
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Bot className="size-4" />
          </button>}
          {sendDialogOpen && <SendToAgentDialog open onClose={() => setSendDialogOpen(false)} initialPrompt={message.text} />}
        </div>
      ) : null}
    </>
  );
}

function AssistantMessage({ message, compact }: { readonly message: ChatMessage; readonly compact: boolean }) {
  const isLimit = isLimitNotice(message.text);
  return (
    <div className="group flex gap-3">
      <ViperBadge aria-hidden size={compact ? 24 : 28} className="mt-0.5" />
      <div className="min-w-0 flex-1 space-y-2">
        <PlanChecklist message={message} />
        <ActivityTimeline message={message} compact={compact} />
        <MemorySuggestions message={message} />
        <BrowserHandoverSection message={message} />
        <SubAgentApprovals message={message} />
        <SubAgentActivity message={message} />
        <BrowserScreenshotsSection message={message} />
        <MessageCharts message={message} />
        <MessageContent message={message} compact={compact} isLimit={isLimit} />
        <FileChangesSummary message={message} />
        <DownloadsSummary message={message} />
        <MessageActions message={message} isLimit={isLimit} compact={compact} />
      </div>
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
