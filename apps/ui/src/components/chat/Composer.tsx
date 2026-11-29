"use client";

import * as React from "react";
import { ArrowUp, Paperclip, Square } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import { followUpSuggestions } from "@/lib/chat/follow-ups";
import { standaloneAuth } from "@/lib/auth/session";
import { BUSY_STATUSES, type SendOptions } from "@/lib/chat/types";
import { useSendOptions } from "@/lib/chat/use-send-options";
import { cn } from "@/lib/utils";
import { ApprovalModePicker } from "./ApprovalModePicker";
import { AttachmentPreview } from "./AttachmentPreview";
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
  prepareAttachment,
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
  const prepared = await Promise.all(attachments.map((item) => prepareAttachment(item)));
  const notes = prepared.map((item) => item.note).filter((note): note is string => Boolean(note)).join("");
  const payloads = prepared.map((item) => item.payload).filter((item): item is NonNullable<typeof item> => Boolean(item));
  const prompt = notes ? (value ? `${value}${notes}` : notes.trim()) : value;
  if (!prompt && payloads.length === 0) return;
  const nextOptions = payloads.length === 0 ? options
    : payloads.length === 1 ? { ...options, image: payloads[0] } : { ...options, image: payloads[0], images: payloads };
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
  clearAttachments();
  void submitWithAttachments(driver, value, attachments, status, options);
}

function ComposerPillBar({ disabled, queueOnly, canSend, compact, onAttach, onSendToAgent }: {
  readonly disabled: boolean; readonly queueOnly: boolean; readonly canSend: boolean; readonly compact: boolean;
  readonly onAttach: () => void; readonly onSendToAgent: () => void;
}) {
  const showMulti = isMultiModelEnabled();
  return (
    <div className="mt-1.5 flex items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" disabled={disabled} onClick={onAttach}
          aria-label="Lampirkan file" title="Lampirkan gambar, video, atau dokumen apa saja"
          className="flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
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
  const { t, locale } = useI18n();
  const options = useSendOptions(compact);
  const [text, setText] = React.useState("");
  const [agentDraft, setAgentDraft] = React.useState<string | null>(null);
  const handoff = usePendingHandoff();
  const inputRef = React.useRef<HTMLTextAreaElement>(null);
  const { answering, busy, queueOnly } = composerStatus(state);
  const mediaDisabled = answering;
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
  // After a reply the suggestions follow it (answer its question, pick its options); a new chat gets generic examples.
  const followUps = React.useMemo(() => (compact ? [] : followUpSuggestions(state.messages, locale)), [state.messages, compact, locale]);
  const suggestion = useRotatingPlaceholder(followUps.length > 0 ? followUps : t.composer.suggestions, !answering && !busy && text === "" && !compact);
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
          <input ref={fileInputRef} type="file" accept={ACCEPTED_MEDIA_TYPES} multiple
            onChange={onFileInputChange} className="hidden" aria-label="Pilih file media" />
          {attachments.length > 0 && <AttachmentPreview attachments={attachments} onRemove={removeAttachment} />}
          {mediaError && <p role="alert" className="mb-1.5 px-1.5 text-xs text-destructive">{mediaError}</p>}
          <label htmlFor="viper-composer" className="sr-only">{placeholder}</label>
          <textarea id="viper-composer" ref={inputRef} rows={1} value={text} placeholder={suggestion ?? placeholder}
            onChange={(event) => setText(event.target.value)} onPaste={handlePaste}
            onKeyDown={(event) => {
              // Tab accepts the example shown as placeholder: it becomes the real text (cursor at the end).
              if (event.key === "Tab" && !event.shiftKey && suggestion && text === "") {
                event.preventDefault();
                setText(suggestion);
                return;
              }
              if (!slash.handleSlashKeyDown(event)) onKeyDownHandler(event, text, submit, state.messages, setText);
            }}
            className={textareaClass(compact)} style={{ maxHeight: MAX_HEIGHT }} />
          {suggestion ? (
            <kbd aria-hidden className="pointer-events-none absolute right-4 top-3.5 hidden rounded-md border border-border/80 bg-muted/60 px-1.5 py-0.5 font-sans text-[11px] text-muted-foreground sm:block">Tab</kbd>
          ) : null}
          <ComposerPillBar disabled={mediaDisabled} canSend={canSubmitDraft(text, attachments, handoff)}
            queueOnly={queueOnly} compact={compact} onAttach={openFilePicker} onSendToAgent={openAgentDialog} />
        </form>
      </div>
      {agentDraft !== null && <SendToAgentDialog open onClose={() => setAgentDraft(null)} initialPrompt={agentDraft} />}
      <p className={cn("mt-1.5 text-center text-xs text-muted-foreground", compact && "sr-only")}>{t.composer.disclaimer}</p>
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
    : busy ? "border-[var(--brand-viper)]/35" : "";
  // Solid card surface instead of the translucent "glass": the composer floats over the messages and must stay readable.
  const surface = dragging ? "glass" : "border-border bg-card shadow-lg";
  return cn("flex w-full flex-col rounded-[26px] border transition-all", surface,
    "focus-within:ring-4 focus-within:ring-[var(--brand-viper)]/15 focus-within:border-[var(--brand-viper)]/40",
    borderClass, compact ? "px-3 pb-2 pt-2.5" : "px-4 pb-3 pt-3.5");
}

function textareaClass(compact: boolean) {
  return cn("w-full resize-none bg-transparent px-1 text-foreground outline-none placeholder:text-muted-foreground disabled:opacity-60",
    compact ? "text-sm leading-6" : "text-[15px] leading-6");
}

/** Idle and empty: the placeholder cycles through example prompts (the accessible label stays `labels.placeholder`). */
function useRotatingPlaceholder(suggestions: readonly string[], active: boolean): string | null {
  const [index, setIndex] = React.useState(0);
  const key = suggestions.join("\n");
  // A new set of suggestions (a new reply) starts from its first, best one.
  React.useEffect(() => { setIndex(0); }, [key]);
  React.useEffect(() => {
    if (!active || suggestions.length < 2) return;
    const timer = window.setInterval(() => setIndex((value) => (value + 1) % suggestions.length), 5000);
    return () => window.clearInterval(timer);
  }, [active, suggestions.length, key]);
  return active && suggestions.length > 0 ? suggestions[index % suggestions.length]! : null;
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
  const round = "flex size-9 shrink-0 items-center justify-center rounded-full outline-none transition-all hover:brightness-110 active:scale-95 focus-visible:ring-2 focus-visible:ring-ring";
  const working = state.status === "running" || state.status === "queued" || state.status === "waiting_for_approval";
  const sendLabel = working ? (queueOnly ? t.composer.queueSend : t.composer.steerSend) : t.composer.send;
  const send = (
    <button type="submit" disabled={!canSend} aria-label={sendLabel} title={sendLabel}
      className={cn(round, working ? "bg-muted text-foreground" : "gloss brand-gradient text-white", "disabled:bg-muted disabled:text-muted-foreground disabled:opacity-60")}>
      <ArrowUp aria-hidden strokeWidth={2.5} className="size-5" />
    </button>
  );
  if (!working) return send;
  return (
    <div className="flex items-center gap-1.5">
      {canSend ? send : null}
      <button type="button" onClick={() => void driver.stop()} aria-label={t.composer.stop} title={t.composer.stop}
        className={cn(round, "gloss brand-gradient text-white")}>
        <Square aria-hidden fill="currentColor" className="size-3.5" />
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
