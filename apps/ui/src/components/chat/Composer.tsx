"use client";

import * as React from "react";
import { ArrowUp, Loader2, Paperclip, Square } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import { standaloneAuth } from "@/lib/auth/session";
import { BUSY_STATUSES, type SendOptions } from "@/lib/chat/types";
import { useSendOptions } from "@/lib/chat/use-send-options";
import { cn } from "@/lib/utils";
import { ApprovalModePicker } from "./ApprovalModePicker";
import { AttachmentPreviewList } from "./AttachmentPreview";
import { ComposerGearMenu } from "./ComposerGearMenu";
import { ComposerHandoffChip } from "./ComposerHandoffChip";
import { EffortPicker } from "./EffortPicker";
import { SendToAgentDialog } from "./SendToAgentDialog";
import { SlashCommandPopup } from "./SlashCommandPopup";
import { ModelPicker } from "./ModelPicker";
import { isMultiModelEnabled } from "@/lib/edition";
import {
  clearPendingHandoff,
  mergeHandoffPrompt,
  usePendingHandoff,
  type PendingHandoff,
} from "@/lib/chat/context-handoff";
import { QueuedInputs, WorkingStrip } from "./QueuedInputs";
import { useDraft } from "./use-draft";
import { useSlashCommands } from "./use-slash-commands";
import {
  ACCEPTED_MEDIA_TYPES,
  prepareAttachments,
  useImageAttachment,
  type AttachedImage,
} from "./use-image-attachment";

const MAX_HEIGHT = 200;
const MAX_DRAFT = 2000;
const DRAFT_EVENT = "viper:composer-draft";

/** Puts text in the composer for the user to finish (starter questions that need a name, etc.). */
export function fillComposer(text: string): void {
  window.dispatchEvent(new CustomEvent(DRAFT_EVENT, { detail: text }));
}

function onKeyDownHandler(
  event: React.KeyboardEvent<HTMLTextAreaElement>,
  text: string,
  submit: () => void,
  messages: readonly { role: string; text: string }[],
  setText: (v: string) => void,
) {
  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
    event.preventDefault();
    submit();
  } else if (event.key === "ArrowUp" && text === "") {
    const lastUserMsg = messages.findLast((m) => m.role === "user");
    if (lastUserMsg) {
      event.preventDefault();
      setText(lastUserMsg.text);
    }
  }
}

function dispatchMessage(
  driver: ReturnType<typeof useChat>["driver"],
  prompt: string,
  status: { answering: boolean; busy: boolean },
  options: SendOptions,
) {
  if (status.answering) void driver.answerInput(prompt);
  else if (status.busy) void driver.steer(prompt, options);
  else void driver.send(prompt, options);
}

async function submitWithAttachments(
  driver: ReturnType<typeof useChat>["driver"],
  value: string,
  attachments: readonly AttachedImage[],
  status: { answering: boolean; busy: boolean },
  options: SendOptions,
) {
  const { images, note } = await prepareAttachments(attachments);
  const prompt = note ? (value ? `${value}${note}` : note.trim()) : value;
  if (!prompt && images.length === 0) return;
  const imagePatch = images.length > 1 ? { image: images[0], images } : (images.length === 1 ? { image: images[0] } : {});
  const nextOptions = { ...options, ...imagePatch };
  dispatchMessage(driver, prompt, status, nextOptions);
}

function submitMessage(
  driver: ReturnType<typeof useChat>["driver"],
  text: string,
  setText: (v: string) => void,
  status: { answering: boolean; busy: boolean },
  options: SendOptions,
  attachments: readonly AttachedImage[],
  clearAttachments: () => void,
  handoff: PendingHandoff | null,
) {
  const raw = text.trim();
  if (raw === "" && attachments.length === 0 && !handoff) return;
  const value = handoff ? mergeHandoffPrompt(handoff, raw) : raw;
  if (handoff) clearPendingHandoff();
  setText("");
  if (attachments.length === 0) {
    dispatchMessage(driver, value, status, options);
    return;
  }
  const queued = [...attachments];
  clearAttachments();
  void submitWithAttachments(driver, value, queued, status, options);
}

function ComposerPillBar({ disabled, queueOnly, canSend, compact, onAttach, onSendToAgent }: {
  readonly disabled: boolean; readonly queueOnly: boolean; readonly canSend: boolean; readonly compact: boolean;
  readonly onAttach: () => void; readonly onSendToAgent: () => void;
}) {
  const showMulti = isMultiModelEnabled();
  return (
    <div className={cn("@container/toolbar flex items-center justify-between gap-1", compact ? "mt-1.5" : "mt-2.5")}>
      <div className="@container/controls flex min-w-0 flex-1 flex-wrap items-center gap-0.5 @sm/toolbar:gap-1 @lg/toolbar:gap-1.5">
        <button type="button" disabled={disabled} onClick={onAttach}
          aria-label="Lampirkan file" title="Lampirkan gambar, video, atau dokumen apa saja"
          className="flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-muted text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
          <Paperclip className="size-4" />
        </button>
        {showMulti ? <ModelPicker disabled={disabled} /> : null}
        <EffortPicker disabled={disabled} />
        <ApprovalModePicker disabled={disabled} />
        <ComposerGearMenu disabled={disabled} compact={compact} onSendToAgent={onSendToAgent} />
      </div>
      <SendOrStop canSend={canSend} queueOnly={queueOnly} />
    </div>
  );
}

function canSubmitDraft(text: string, attachments: readonly AttachedImage[], handoff: PendingHandoff | null): boolean {
  return Boolean(text.trim() || attachments.length > 0 || handoff);
}

/**
 * Message box: grows with the text (Shift+Enter = new line, Enter = send, IME-safe), model, mode, approval,
 * gear menu (agent & sub-agent controls) + `/` slash commands on the left, send/stop on the right.
 */
export function Composer({ compact = false }: { readonly compact?: boolean }) {
  const { state, driver } = useChat();
  const { t } = useI18n();
  const options = useSendOptions(compact);
  const [text, setText] = React.useState("");
  const [agentDraft, setAgentDraft] = React.useState<string | null>(null);
  const handoff = usePendingHandoff();
  const inputRef = React.useRef<HTMLTextAreaElement>(null);
  const { answering, busy, queueOnly } = composerStatus(state);
  const mediaDisabled = busy || answering;
  const openAgentDialog = React.useCallback(() => setAgentDraft(text.startsWith("/") ? "" : text), [text]);
  const slash = useSlashCommands({ text, setText, includeStandalone: standaloneAuth() && !compact, onSendToAgent: openAgentDialog });
  const {
    attachments, error: mediaError, isDragging, fileInputRef,
    handlePaste, handleDrop, handleDragOver, handleDragLeave,
    removeAttachment, clearAttachments, openFilePicker, onFileInputChange,
  } = useImageAttachment(mediaDisabled);
  useDrafts(setText, inputRef);
  useDraft(state.conversationId, text, setText);
  useAutosize(inputRef, text);

  const placeholder = placeholderFor(answering, busy, queueOnly, t.composer);
  const submit = () => {
    if (slash.tryExecuteExact(text)) return;
    submitMessage(driver, text, setText, { answering, busy }, options, attachments, clearAttachments, handoff);
  };

  return (
    <div className="w-full">
      <QueuedInputs compact={compact} />
      <div className="relative">
        {slash.isOpen ? (
          <SlashCommandPopup commands={slash.matchingCommands} selectedIndex={slash.selectedIndex}
            onSelect={slash.executeCommand} onHover={slash.setSelectedIndex} />
        ) : null}
        <form onSubmit={(event) => { event.preventDefault(); submit(); }}
          onDragOver={handleDragOver} onDragLeave={handleDragLeave} onDrop={handleDrop}
          className={formClass(isDragging, busy, compact)}>
          <WorkingStrip queueOnly={queueOnly} />
          {handoff ? <ComposerHandoffChip handoff={handoff} /> : null}
          <input ref={fileInputRef} type="file" multiple accept={ACCEPTED_MEDIA_TYPES}
            onChange={onFileInputChange} className="hidden" aria-label="Pilih file media" />
          <AttachmentPreviewList attachments={attachments} onRemove={removeAttachment} />
          {mediaError && <p role="alert" className="mb-1.5 rounded-xl border border-border bg-muted/70 px-2.5 py-1 text-xs text-foreground">{mediaError}</p>}
          <label htmlFor="viper-composer" className="sr-only">{placeholder}</label>
          <textarea id="viper-composer" ref={inputRef} rows={1} value={text} placeholder={placeholder}
            onChange={(event) => setText(event.target.value)} onPaste={handlePaste}
            onKeyDown={(event) => { if (!slash.handleSlashKeyDown(event)) onKeyDownHandler(event, text, submit, state.messages, setText); }}
            className={textareaClass(compact)} style={{ maxHeight: MAX_HEIGHT }} />
          <ComposerPillBar disabled={mediaDisabled} canSend={canSubmitDraft(text, attachments, handoff)}
            queueOnly={queueOnly} compact={compact} onAttach={openFilePicker} onSendToAgent={openAgentDialog} />
        </form>
      </div>
      {agentDraft !== null && <SendToAgentDialog open onClose={() => setAgentDraft(null)} initialPrompt={agentDraft} />}
      <p className={cn("mt-2 text-center text-xs text-muted-foreground", compact && "sr-only")}>{t.composer.disclaimer}</p>
    </div>
  );
}

/** Answering a question, working (steer or queue), or idle. */
function composerStatus(state: ReturnType<typeof useChat>["state"]) {
  const answering = state.status === "waiting_for_input";
  return { answering, busy: BUSY_STATUSES.includes(state.status) && !answering,
    queueOnly: state.canSteer === false || state.status === "waiting_for_approval" };
}

function formClass(dragging: boolean, busy: boolean, compact: boolean) {
  const borderClass = dragging
    ? "border-dashed border-[var(--brand-viper)] bg-[var(--brand-viper)]/5"
    : busy ? "border-[var(--brand-viper)]/35" : "border-input";
  return cn("flex w-full flex-col rounded-[22px] border bg-card shadow-(--elevation) transition focus-within:border-brand-viper/65 focus-within:ring-3 focus-within:ring-brand-viper/10",
    borderClass, compact ? "px-2.5 pb-2 pt-2.5" : "px-3 pb-2.5 pt-3 sm:px-3.5 sm:pb-3 sm:pt-3.5");
}

function textareaClass(compact: boolean) {
  return cn("w-full resize-none bg-transparent px-1.5 text-foreground outline-none placeholder:text-muted-foreground disabled:opacity-60",
    compact ? "text-sm leading-6" : "min-h-8 text-base leading-6");
}

function placeholderFor(answering: boolean, busy: boolean, queueOnly: boolean, labels: ReturnType<typeof useI18n>["t"]["composer"]): string {
  if (answering) return labels.answering;
  if (!busy) return labels.placeholder;
  return queueOnly ? labels.queuePlaceholder : labels.steerPlaceholder;
}

/** Idle: send. Busy: stop, plus send-guidance (or add-to-queue) once something is typed. */
function SendOrStop({ canSend, queueOnly }: { readonly canSend: boolean; readonly queueOnly: boolean }) {
  const { state, driver } = useChat();
  const { t } = useI18n();
  const round = "flex size-9 shrink-0 items-center justify-center rounded-xl outline-none transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring";
  const working = state.status === "running" || state.status === "queued" || state.status === "waiting_for_approval";
  const sendLabel = working ? (queueOnly ? t.composer.queueSend : t.composer.steerSend) : t.composer.send;
  const send = (
    <button type="submit" disabled={!canSend} aria-label={sendLabel} title={sendLabel}
      className={cn(round, working ? "bg-muted text-foreground" : "bg-primary text-primary-foreground", "disabled:cursor-default disabled:bg-muted disabled:text-muted-foreground")}>
      <ArrowUp aria-hidden strokeWidth={2.5} className="size-5" />
    </button>
  );
  if (!working) return send;
  const stopping = Boolean(state.stopping);
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {canSend ? send : null}
      <button type="button" disabled={stopping} onClick={() => void driver.stop()} aria-label={t.composer.stop} title={t.composer.stop}
        className={cn(round, "bg-primary text-primary-foreground disabled:opacity-60")}>
        {stopping ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <Square aria-hidden fill="currentColor" className="size-3.5" />}
      </button>
    </div>
  );
}

/**
 * Text that arrives from outside the box: `?prompt=` from landing examples (pre-fill only: a link must never
 * send a message on the user's behalf) and fillComposer() from starter questions.
 */
function useDrafts(setText: (text: string) => void, inputRef: React.RefObject<HTMLTextAreaElement | null>) {
  React.useEffect(() => {
    const put = (value: string) => requestAnimationFrame(() => {
      setText(value.slice(0, MAX_DRAFT));
      const element = inputRef.current;
      element?.focus();
      element?.setSelectionRange(value.length, value.length);
    });
    const prompt = new URLSearchParams(window.location.search).get("prompt");
    const first = prompt ? put(prompt) : undefined;
    const onDraft = (event: Event) => { put(String((event as CustomEvent<string>).detail ?? "")); };
    window.addEventListener(DRAFT_EVENT, onDraft);
    return () => {
      if (first !== undefined) cancelAnimationFrame(first);
      window.removeEventListener(DRAFT_EVENT, onDraft);
    };
  }, [setText, inputRef]);
}

function useAutosize(inputRef: React.RefObject<HTMLTextAreaElement | null>, text: string) {
  React.useLayoutEffect(() => {
    const element = inputRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, MAX_HEIGHT)}px`;
  }, [inputRef, text]);
}
