"use client";

import * as React from "react";
import type { PartialKind } from "@/lib/chat/partial-label";
import { BUSY_STATUSES } from "@/lib/chat/types";
import { useChat } from "@/lib/chat/use-chat";
import { isProEdition } from "@/lib/edition";

type Kinds = ReadonlyMap<string, PartialKind>;
const NONE: Kinds = new Map();

/**
 * Which answers of the open conversation came from a partial run (by answerId). Asked again when a run ends or a new answer
 * arrives from elsewhere; never while a run works. A failed request keeps the chat as it is, without signs.
 */
export function usePartialAnswers(): Kinds {
  const { state, driver } = useChat();
  const { conversationId } = state;
  const busy = BUSY_STATUSES.includes(state.status);
  const latest = state.messages.findLast(message => message.answerId)?.answerId;
  const [entry, setEntry] = React.useState<{ readonly id: string; readonly kinds: Kinds }>();

  React.useEffect(() => {
    if (!conversationId || !latest || busy || !isProEdition() || !driver.partialAnswers) return;
    let stale = false;
    driver.partialAnswers(conversationId).then(answers => {
      if (!stale) setEntry({ id: conversationId, kinds: new Map(answers.map(answer => [answer.messageId, answer.kind])) });
    }, () => undefined);
    return () => { stale = true; };
  }, [driver, conversationId, latest, busy]);

  return entry && entry.id === conversationId ? entry.kinds : NONE;
}
