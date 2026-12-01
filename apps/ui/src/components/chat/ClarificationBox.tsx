"use client";

import * as React from "react";
import { MessageCircleQuestion } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import { answerPayload, type AskAnswer } from "@/lib/ask-user/request";
import { AskUserCard } from "./AskUserCard";

/**
 * Viper's question while the run waits for the user. A structured question (viper_ask_user) shows the choice card; a plain
 * one shows its text and is answered in the composer below, which also works for structured ones (typed reply).
 */
export function ClarificationBox() {
  const { state, driver } = useChat();
  const { t } = useI18n();
  if (state.status !== "waiting_for_input" || !state.input) return null;
  const request = state.input.request;
  if (request) {
    const submit = (answer: AskAnswer) => {
      const payload = answerPayload(request, answer);
      return driver.answerInput(payload.text, payload.data);
    };
    return <AskUserCard request={request} onSubmit={submit} />;
  }
  return (
    <div role="region" aria-label={t.clarification.title} className="rounded-2xl border border-border bg-background p-4 shadow-sm">
      <div className="flex items-center gap-2 text-sm font-medium">
        <MessageCircleQuestion className="size-4 text-[var(--brand-viper)]" />
        {t.clarification.title}
      </div>
      <p className="mt-1.5 break-words text-sm leading-6">{state.input.question}</p>
    </div>
  );
}
