"use client";

import * as React from "react";

const PREFIX = "viper:draft:";
const MAX_DRAFT = 4000;

const keyOf = (conversationId: string | null) => PREFIX + (conversationId ?? "new");

function readDraft(conversationId: string | null): string {
  try {
    return window.sessionStorage.getItem(keyOf(conversationId)) ?? "";
  } catch {
    return "";
  }
}

function writeDraft(conversationId: string | null, text: string): void {
  try {
    if (text === "") window.sessionStorage.removeItem(keyOf(conversationId));
    else window.sessionStorage.setItem(keyOf(conversationId), text.slice(0, MAX_DRAFT));
  } catch { /* storage blocked: the draft only lives in this page */ }
}

/**
 * Unsent text survives a reload and switching conversations (per conversation, this tab only).
 * Loads when the conversation changes, saves on every edit.
 */
export function useDraft(conversationId: string | null, text: string, setText: (text: string) => void): void {
  const loaded = React.useRef<string | null | undefined>(undefined);
  React.useEffect(() => {
    if (loaded.current === conversationId) return;
    loaded.current = conversationId;
    setText(readDraft(conversationId));
  }, [conversationId, setText]);
  React.useEffect(() => {
    if (loaded.current === conversationId) writeDraft(conversationId, text);
  }, [conversationId, text]);
}
