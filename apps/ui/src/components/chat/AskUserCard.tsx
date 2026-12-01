"use client";

import * as React from "react";
import { MessageCircleQuestion, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { answerReady, type AskAnswer, type AskRequest } from "@/lib/ask-user/request";

/**
 * Viper's structured question (PLAN-ASK-USER P1): options as radio buttons or checkboxes, a recommended badge, an optional
 * typed answer, and "let Viper decide". Native inputs give keyboard (arrows/space/tab) and screen-reader support; rows are
 * at least 44 px high for touch. A successful send locks the card (no second answer); a failed send unlocks it again.
 * Question text is rendered as plain text.
 */
const COPY = {
  id: { title: "Viper bertanya", recommended: "Rekomendasi", other: "Jawaban lain / catatan", placeholder: "Tulis jawaban atau catatan…",
    send: "Kirim jawaban", decide: "Biarkan Viper memutuskan", decideText: "Silakan putuskan sendiri, pilih yang paling masuk akal.",
    answered: "Dijawab", sending: "Mengirim…" },
  en: { title: "Viper asks", recommended: "Recommended", other: "Other answer / note", placeholder: "Type an answer or a note…",
    send: "Send answer", decide: "Let Viper decide", decideText: "Please decide yourself and pick the most sensible option.",
    answered: "Answered", sending: "Sending…" },
} as const;
type Copy = (typeof COPY)["id" | "en"];

function OptionRow({ request, option, checked, disabled, copy, onToggle }: {
  readonly request: AskRequest; readonly option: AskRequest["options"][number]; readonly checked: boolean; readonly disabled: boolean;
  readonly copy: Copy; readonly onToggle: (id: string) => void;
}) {
  return (
    <label className={cn("flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 text-sm transition-colors",
      checked ? "border-[var(--brand-viper)] bg-[var(--brand-viper)]/5" : "border-border hover:bg-muted/50", disabled && "cursor-default opacity-70")}>
      <input type={request.multiSelect ? "checkbox" : "radio"} name="viper-ask-option" value={option.id} checked={checked} disabled={disabled}
        onChange={() => onToggle(option.id)} className="mt-0.5 size-4 shrink-0 accent-[var(--brand-viper)]" />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2 font-medium">
          {option.label}
          {option.recommended ? <span className="rounded-full bg-[var(--brand-viper)]/10 px-2 py-0.5 text-[11px] font-medium text-[var(--brand-viper)]">{copy.recommended}</span> : null}
        </span>
        {option.description ? <span className="mt-0.5 block text-xs text-muted-foreground">{option.description}</span> : null}
      </span>
    </label>
  );
}

function Header({ request, copy, answered }: { readonly request: AskRequest; readonly copy: Copy; readonly answered: boolean }) {
  return (
    <>
      <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
        <MessageCircleQuestion className="size-4 shrink-0 text-[var(--brand-viper)]" />
        <span>{copy.title}</span>
        {request.header ? <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{request.header}</span> : null}
        {answered ? <span className="ml-auto text-xs font-normal text-muted-foreground">{copy.answered}</span> : null}
      </div>
      <p className="whitespace-pre-wrap break-words text-sm leading-6">{request.question}</p>
      {request.context ? <p className="mt-1 whitespace-pre-wrap break-words text-xs text-muted-foreground">{request.context}</p> : null}
    </>
  );
}

function FreeText({ request, copy, value, disabled, onChange }: {
  readonly request: AskRequest; readonly copy: Copy; readonly value: string; readonly disabled: boolean; readonly onChange: (value: string) => void;
}) {
  if (!request.allowFreeText) return null;
  return (
    <label className="mt-3 block text-xs font-medium text-muted-foreground">
      {request.options.length > 0 ? copy.other : null}
      <textarea value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled} rows={1} maxLength={4000}
        placeholder={copy.placeholder} className="mt-1.5 w-full resize-y rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring" />
    </label>
  );
}

/** "Let Viper decide": a typed answer when allowed, else the recommended option(s); absent when neither is possible. */
function decideAnswer(request: AskRequest, copy: Copy): AskAnswer | undefined {
  if (request.allowFreeText) return { selected: [], freeText: copy.decideText };
  const recommended = request.options.filter((option) => option.recommended).map((option) => option.id);
  const selected = request.multiSelect ? recommended : recommended.slice(0, 1);
  return selected.length > 0 ? { selected, freeText: "" } : undefined;
}

/** Answer being composed, plus a send that locks after success and unlocks after a failure. */
function useAskState(request: AskRequest, onSubmit: (answer: AskAnswer) => Promise<void> | void) {
  const [selected, setSelected] = React.useState<readonly string[]>([]);
  const [freeText, setFreeText] = React.useState("");
  const [phase, setPhase] = React.useState<"idle" | "sending" | "sent">("idle");
  const toggle = (id: string) => setSelected((current) => request.multiSelect
    ? (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]) : [id]);
  const send = async (value: AskAnswer) => {
    if (phase !== "idle" || !answerReady(request, value)) return;
    setPhase("sending");
    try { await onSubmit(value); setPhase("sent"); } catch { setPhase("idle"); }
  };
  return { answer: { selected, freeText } as AskAnswer, toggle, setFreeText, phase, send };
}

export function AskUserCard({ request, onSubmit, answered }: {
  readonly request: AskRequest;
  readonly onSubmit: (answer: AskAnswer) => Promise<void> | void;
  /** Set once the question was answered (this tab or another): the card is read-only. */
  readonly answered?: AskAnswer;
}) {
  const { locale } = useI18n();
  const copy = COPY[locale === "en" ? "en" : "id"];
  const { answer, toggle, setFreeText, phase, send } = useAskState(request, onSubmit);
  const shown = answered ?? answer;
  const locked = answered !== undefined || phase !== "idle";
  const decide = decideAnswer(request, copy);
  return (
    <section role="region" aria-label={copy.title} className="rounded-2xl border border-border bg-background p-4 shadow-md">
      <Header request={request} copy={copy} answered={answered !== undefined} />
      {request.options.length > 0 ? (
        <div role={request.multiSelect ? "group" : "radiogroup"} aria-label={request.question} className="mt-3 space-y-2">
          {request.options.map((option) => (
            <OptionRow key={option.id} request={request} option={option} checked={shown.selected.includes(option.id)} disabled={locked} copy={copy} onToggle={toggle} />
          ))}
        </div>
      ) : null}
      <FreeText request={request} copy={copy} value={shown.freeText} disabled={locked} onChange={setFreeText} />
      {answered ? null : (
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          {decide ? <Button type="button" variant="ghost" size="sm" disabled={locked} onClick={() => void send(decide)} className="text-muted-foreground hover:text-foreground">{copy.decide}</Button> : null}
          <Button type="button" size="sm" disabled={locked || !answerReady(request, answer)} onClick={() => void send(answer)}>
            <Send />{phase === "sending" ? copy.sending : copy.send}
          </Button>
        </div>
      )}
    </section>
  );
}
