"use client";

import * as React from "react";
import { ArrowUp, Paperclip, Square, Video, X } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import { usePrefs } from "@/lib/prefs";
import { BUSY_STATUSES } from "@/lib/chat/types";
import { cn } from "@/lib/utils";
import { EffortPicker } from "./EffortPicker";
import { ModelPicker } from "./ModelPicker";
import { ApprovalModePicker } from "./ApprovalModePicker";
import { isMultiModelEnabled } from "@/lib/edition";
import { QueuedInputs, WorkingStrip } from "./QueuedInputs";
import { useDraft } from "./use-draft";
import { useImageAttachment, prepareAttachment, type AttachedImage } from "./use-image-attachment";
import { SlashCommandPopup } from "./SlashCommandPopup";
import { useSlashCommands } from "./use-slash-commands";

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

async function submitMessage(
  driver: ReturnType<typeof useChat>["driver"],
  text: string,
  setText: (v: string) => void,
  status: { answering: boolean; busy: boolean },
  effort: "low" | "medium" | "high",
  attachment: AttachedImage | null,
  removeAttachment: () => void,
) {
  const value = text.trim();
  if (value === "" && !attachment) return;
  setText("");
  const currentAttachment = attachment;
  removeAttachment();

  let finalPrompt = value;
  let imagePayload: { data: string; mimeType: string; name?: string } | undefined;
  if (currentAttachment) {
    const { payload, note } = await prepareAttachment(currentAttachment);
    imagePayload = payload;
    if (note) finalPrompt = finalPrompt ? `${finalPrompt}${note}` : note.trim();
  }

  if (status.answering) void driver.answerInput(finalPrompt);
  else if (status.busy) void driver.steer(finalPrompt, { effort, image: imagePayload });
  else void driver.send(finalPrompt, { effort, image: imagePayload });
}

function ComposerPillBar({
  disabled,
  canSend,
  queueOnly,
  onAttach,
}: {
  readonly disabled: boolean;
  readonly canSend: boolean;
  readonly queueOnly: boolean;
  readonly onAttach: () => void;
}) {
  const showMulti = isMultiModelEnabled();
  return (
    <div className="mt-1.5 flex items-center justify-between gap-2">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={disabled}
          onClick={onAttach}
          aria-label="Lampirkan media"
          title="Lampirkan gambar atau video (PNG, JPG, MP4, WebM, MOV)"
          className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          <Paperclip className="size-3.5" />
        </button>
        {showMulti ? <ModelPicker disabled={disabled} /> : null}
        <EffortPicker disabled={disabled} />
        <ApprovalModePicker disabled={disabled} />
      </div>
      <SendOrStop canSend={canSend} queueOnly={queueOnly} />
    </div>
  );
}

function AttachmentPreview({ attachment, onRemove }: { readonly attachment: AttachedImage; readonly onRemove: () => void }) {
  const isVideo = attachment.isVideo || attachment.mimeType.startsWith("video/");
  return (
    <div className="mb-2 flex items-center gap-2 rounded-xl border border-border/80 bg-muted/60 p-1.5 pr-2.5 max-w-xs">
      {isVideo ? (
        <div className="relative flex size-10 shrink-0 items-center justify-center rounded-lg bg-black text-white ring-1 ring-border/50 overflow-hidden">
          <video src={attachment.previewUrl} className="size-full object-cover opacity-80" />
          <span className="absolute inset-0 flex items-center justify-center bg-black/30">
            <Video className="size-4 text-white" />
          </span>
        </div>
      ) : (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img src={attachment.previewUrl} alt={attachment.name} className="size-10 rounded-lg object-cover ring-1 ring-border/50" />
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-medium text-foreground">{attachment.name}</p>
        <p className="text-[10px] text-muted-foreground">
          {isVideo ? "Video • " : ""}{Math.round(attachment.size / 1024)} KB
        </p>
      </div>
      <button type="button" onClick={onRemove} aria-label="Hapus lampiran"
        className="flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-background hover:text-foreground">
        <X className="size-3.5" />
      </button>
    </div>
  );
}

function composerStyle(isDragging: boolean, busy: boolean, compact: boolean): string {
  const border = isDragging ? "border-dashed border-[var(--brand-viper)] bg-[var(--brand-viper)]/5" : busy ? "border-[var(--brand-viper)]/35" : "border-border";
  const padding = compact ? "px-2.5 pb-2 pt-2.5" : "px-3 pb-2.5 pt-3";
  return cn("flex w-full flex-col rounded-3xl border bg-background shadow-sm transition-colors focus-within:border-ring/60", border, padding);
}

function useComposerFlags(status: string, canSteer?: boolean) {
  const answering = status === "waiting_for_input";
  const busy = BUSY_STATUSES.includes(status as (typeof BUSY_STATUSES)[number]) && !answering;
  const queueOnly = canSteer === false || status === "waiting_for_approval";
  return { answering, busy, queueOnly };
}

/**
 * Message box: grows with text, image attachment/paste support, mode picker on left, send/stop on right.
 */
export function Composer({ compact = false }: { readonly compact?: boolean }) {
  const { state, driver } = useChat();
  const { t } = useI18n();
  const { effort, approvalMode } = usePrefs();
  const [text, setText] = React.useState("");
  const inputRef = React.useRef<HTMLTextAreaElement>(null);
  const {
    attachment, isDragging, fileInputRef,
    handlePaste, handleDrop, handleDragOver, handleDragLeave,
    removeAttachment, openFilePicker, onFileInputChange,
  } = useImageAttachment();

  useDrafts(setText, inputRef);
  useDraft(state.conversationId, text, setText);
  useAutosize(inputRef, text);

  const slash = useSlashCommands({ text, setText, effort, approvalMode });
  const { answering, busy, queueOnly } = useComposerFlags(state.status, state.canSteer);
  const placeholder = placeholderFor(answering, busy, queueOnly, t.composer);
  const canSend = text.trim() !== "" || Boolean(attachment);
  const submit = () => {
    if (slash.tryExecuteExact(text)) return;
    submitMessage(driver, text, setText, { answering, busy }, effort, attachment, removeAttachment);
  };

  return (
    <div className="w-full">
      <QueuedInputs compact={compact} />
      <div className="relative">
        {slash.isOpen ? (
          <SlashCommandPopup
            commands={slash.matchingCommands}
            selectedIndex={slash.selectedIndex}
            onSelect={slash.executeCommand}
            onHover={slash.setSelectedIndex}
          />
        ) : null}
        <form
          onSubmit={(e) => { e.preventDefault(); submit(); }}
          onDragOver={handleDragOver} onDragLeave={handleDragLeave} onDrop={handleDrop}
          className={composerStyle(isDragging, busy, compact)}
        >
          <WorkingStrip queueOnly={queueOnly} />
          <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/quicktime,video/webm,video/x-matroska" onChange={onFileInputChange} className="hidden" />
          {attachment ? <AttachmentPreview attachment={attachment} onRemove={removeAttachment} /> : null}
          <label htmlFor="viper-composer" className="sr-only">{placeholder}</label>
          <textarea
            id="viper-composer" ref={inputRef} rows={1} value={text} placeholder={placeholder}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (!slash.handleSlashKeyDown(e)) onKeyDownHandler(e, text, submit, state.messages, setText); }}
            onPaste={handlePaste}
            className={cn("w-full resize-none bg-transparent px-1.5 text-foreground outline-none placeholder:text-muted-foreground disabled:opacity-60",
              compact ? "text-sm leading-6" : "text-[15px] leading-6")}
            style={{ maxHeight: MAX_HEIGHT }}
          />
          <ComposerPillBar disabled={busy || answering} canSend={canSend} queueOnly={queueOnly} onAttach={openFilePicker} />
        </form>
      </div>
      <p className={cn("mt-1.5 text-center text-xs text-muted-foreground", compact && "sr-only")}>{t.composer.disclaimer}</p>
    </div>
  );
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
  const round = "flex size-8 items-center justify-center rounded-full bg-foreground text-background outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring";
  const working = state.status === "running" || state.status === "queued" || state.status === "waiting_for_approval";
  const sendLabel = working ? (queueOnly ? t.composer.queueSend : t.composer.steerSend) : t.composer.send;
  const send = (
    <button type="submit" disabled={!canSend} aria-label={sendLabel} title={sendLabel}
      className={cn(round, working && "bg-muted text-foreground", "disabled:bg-muted disabled:text-muted-foreground")}>
      <ArrowUp className="size-4" />
    </button>
  );
  if (!working) return send;
  return (
    <div className="flex items-center gap-1.5">
      {canSend ? send : null}
      <button type="button" onClick={() => void driver.stop()} aria-label={t.composer.stop} title={t.composer.stop}
        className="flex h-8 items-center gap-1.5 rounded-full bg-foreground pl-2.5 pr-3 text-xs font-medium text-background outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring">
        <Square className="size-3 fill-current" />
        <span aria-hidden>{t.composer.stop}</span>
      </button>
    </div>
  );
}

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
