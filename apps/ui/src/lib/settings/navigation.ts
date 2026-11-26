"use client";

export type SettingsTab =
  | "profile"
  | "security"
  | "tokens"
  | "plugins"
  | "general"
  | "model"
  | "agents"
  | "data"
  | "memory"
  | "about";

export const OPEN_SETTINGS_EVENT = "viper:open-settings";

export function openSettingsTab(tab?: SettingsTab, agentId?: string): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OPEN_SETTINGS_EVENT, { detail: { tab, agentId } }));
  }
}
