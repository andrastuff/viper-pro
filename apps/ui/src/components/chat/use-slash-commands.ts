"use client";

import * as React from "react";
import { updatePrefs, type ApprovalMode, type Effort } from "@/lib/prefs";
import {
  findMatchingCommands,
  matchExactCommand,
  type SlashCommand,
} from "./slash-commands";

interface UseSlashCommandsOptions {
  readonly text: string;
  readonly setText: (v: string) => void;
  readonly effort: Effort;
  readonly approvalMode: ApprovalMode;
}

const NEXT_EFFORT: Record<Effort, Effort> = {
  low: "medium",
  medium: "high",
  high: "low",
};

const DISPATCH_EVENTS: Record<string, string> = {
  status: "viper:open-status",
  help: "viper:open-status",
  new: "viper:new-chat",
  clear: "viper:new-chat",
  skills: "viper:open-skills",
  plugins: "viper:open-plugins",
  model: "viper:open-settings",
};

function runSlashAction(id: string, effort: Effort, approvalMode: ApprovalMode) {
  const eventName = DISPATCH_EVENTS[id];
  if (eventName) {
    window.dispatchEvent(new CustomEvent(eventName));
  } else if (id === "mode") {
    updatePrefs({ effort: NEXT_EFFORT[effort] });
  } else if (id === "allow") {
    updatePrefs({ approvalMode: approvalMode === "always_allow" ? "ask" : "always_allow" });
  }
}

function handleKeyNav(key: string, count: number, setIndex: React.Dispatch<React.SetStateAction<number>>): boolean {
  if (key === "ArrowDown") {
    setIndex((prev) => (prev + 1) % count);
    return true;
  }
  if (key === "ArrowUp") {
    setIndex((prev) => (prev - 1 + count) % count);
    return true;
  }
  return false;
}

export function useSlashCommands({ text, setText, effort, approvalMode }: UseSlashCommandsOptions) {
  const [selectedIndex, setSelectedIndex] = React.useState(0);
  const [dismissed, setDismissed] = React.useState(false);
  const [prevText, setPrevText] = React.useState(text);

  if (text !== prevText) {
    setPrevText(text);
    setSelectedIndex(0);
    setDismissed(false);
  }

  const matchingCommands = React.useMemo(() => (
    dismissed || !text.startsWith("/") ? [] : findMatchingCommands(text)
  ), [text, dismissed]);

  const isOpen = matchingCommands.length > 0;
  const executeCommand = React.useCallback((cmd: SlashCommand) => {
    setText("");
    runSlashAction(cmd.id, effort, approvalMode);
  }, [setText, effort, approvalMode]);

  const tryExecuteExact = React.useCallback((input: string): boolean => {
    const matched = matchExactCommand(input);
    if (matched) { executeCommand(matched); return true; }
    return false;
  }, [executeCommand]);

  const handleSlashKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!isOpen) return false;
    if (handleKeyNav(event.key, matchingCommands.length, setSelectedIndex)) {
      event.preventDefault(); return true;
    }
    if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      const target = matchingCommands[selectedIndex];
      if (target) executeCommand(target);
      return true;
    }
    if (event.key === "Escape") {
      event.preventDefault(); setDismissed(true); return true;
    }
    return false;
  }, [isOpen, matchingCommands, selectedIndex, executeCommand]);

  return { isOpen, matchingCommands, selectedIndex, setSelectedIndex, executeCommand, tryExecuteExact, handleSlashKeyDown };
}
