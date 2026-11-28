"use client";

import * as React from "react";
import { updatePrefs, usePrefs } from "@/lib/prefs";
import { openSettingsTab, type SettingsTab } from "@/lib/settings/navigation";
import {
  findMatchingCommands,
  matchExactCommand,
  type SlashCommand,
} from "./slash-commands";

interface UseSlashCommandsOptions {
  readonly text: string;
  readonly setText: (v: string) => void;
  readonly includeStandalone?: boolean;
  readonly onSendToAgent?: () => void;
}

const NEXT_EFFORT = { low: "medium", medium: "high", high: "low" } as const;

const DISPATCH_EVENTS: Record<string, string> = {
  status: "viper:open-status",
  help: "viper:open-status",
  new: "viper:new-chat",
  clear: "viper:new-chat",
  split: "viper:split-chat",
  plan: "viper:open-plan",
  skills: "viper:open-skills",
  editor: "viper:open-editor",
  terminal: "viper:open-terminal",
  diagnostics: "viper:open-diagnostics",
  artifacts: "viper:open-artifacts",
};

const SETTINGS_TABS: Record<string, SettingsTab> = {
  agent: "agents",
  plugins: "plugins",
  model: "model",
};

function runSlashAction(
  id: string,
  prefs: ReturnType<typeof usePrefs>,
  onSendToAgent?: () => void,
) {
  const tab = SETTINGS_TABS[id];
  if (tab) { openSettingsTab(tab); return; }
  const eventName = DISPATCH_EVENTS[id];
  if (eventName) { window.dispatchEvent(new CustomEvent(eventName)); return; }
  if (id === "send-agent") { onSendToAgent?.(); return; }
  if (id === "mode") { updatePrefs({ effort: NEXT_EFFORT[prefs.effort] }); return; }
  if (id === "allow") {
    updatePrefs({ approvalMode: prefs.approvalMode === "always_allow" ? "ask" : "always_allow" });
    return;
  }
  if (id === "delegation") {
    updatePrefs({ delegation: prefs.delegation === "auto" ? "off" : "auto" });
  }
}

function isSelectCommandKey(event: React.KeyboardEvent<HTMLTextAreaElement>): boolean {
  return (event.key === "Enter" || event.key === "Tab") && !event.shiftKey && !event.nativeEvent.isComposing;
}

export function useSlashCommands({
  text,
  setText,
  includeStandalone = true,
  onSendToAgent,
}: UseSlashCommandsOptions) {
  const prefs = usePrefs();
  const [selection, setSelection] = React.useState<{ readonly text: string; readonly index: number }>({ text: "", index: 0 });
  const [dismissedText, setDismissedText] = React.useState<string | null>(null);

  const dismissed = dismissedText === text;
  const matchingCommands = React.useMemo(() => (
    dismissed || !text.startsWith("/") ? [] : findMatchingCommands(text, includeStandalone)
  ), [text, dismissed, includeStandalone]);

  const rawIndex = selection.text === text ? selection.index : 0;
  const selectedIndex = matchingCommands.length > 0 ? Math.min(rawIndex, matchingCommands.length - 1) : 0;
  const setSelectedIndex = React.useCallback((index: number) => {
    setSelection({ text, index });
  }, [text]);

  const isOpen = matchingCommands.length > 0;
  const executeCommand = React.useCallback((cmd: SlashCommand) => {
    setText("");
    setDismissedText(null);
    runSlashAction(cmd.id, prefs, onSendToAgent);
  }, [setText, prefs, onSendToAgent]);

  const tryExecuteExact = React.useCallback((input: string): boolean => {
    const matched = matchExactCommand(input, includeStandalone);
    if (!matched) return false;
    executeCommand(matched);
    return true;
  }, [executeCommand, includeStandalone]);

  const handleSlashKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!isOpen) return false;
    const count = matchingCommands.length;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setSelectedIndex((selectedIndex + (event.key === "ArrowDown" ? 1 : -1) + count) % count);
      return true;
    }
    if (isSelectCommandKey(event)) {
      event.preventDefault();
      const target = matchingCommands[selectedIndex];
      if (target) executeCommand(target);
      return true;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      setDismissedText(text);
      return true;
    }
    return false;
  }, [isOpen, matchingCommands, selectedIndex, setSelectedIndex, executeCommand, text]);

  return { isOpen, matchingCommands, selectedIndex, setSelectedIndex, executeCommand, tryExecuteExact, handleSlashKeyDown };
}
