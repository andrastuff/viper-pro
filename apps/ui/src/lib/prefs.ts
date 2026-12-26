"use client";

import { useSyncExternalStore } from "react";
import { PREFS_KEY } from "./theme-boot";
import { RUN_TOKEN_BUDGETS, type RunTokenBudget } from "./chat/run-token-budget";

/** Per-browser preferences (localStorage). Never security relevant: losing them only resets the UI. */
export type Theme = "system" | "light" | "dark";
export type Locale = "id" | "en";
export type Effort = "low" | "medium" | "high";
export type DelegationMode = "auto" | "off";
export type ApprovalMode = "ask" | "ask_risky" | "always_allow";

export interface Prefs {
  readonly theme: Theme;
  readonly locale: Locale;
  /** Composer mode for new messages (engine StartRun.options.effort). */
  readonly effort: Effort;
  readonly tokenBudget: RunTokenBudget;
  /** Sub-agent delegation mode: auto (allow sub-agents) or off (single-agent direct answer). */
  readonly delegation: DelegationMode;
  /** Conversation ids pinned to the top of the history. */
  readonly pinned: readonly string[];
  /** Max automatic "lanjut" in a row when a run stops at a limit (0 = always ask). */
  readonly autoContinue: number;
  /** Browser mirror of the account approval mode in standalone Pro. */
  readonly approvalMode: ApprovalMode;
  /** Compact repetitive shell output (RTK-style) to save context tokens. */
  readonly compactShellOutput: boolean;
  /** Auto-distill recovered tool errors into concise pitfall memory. */
  readonly autoPitfallMemory: boolean;
  /** Background memory consolidation (Dreaming) toggle (UI-first). */
  readonly dreamingEnabled: boolean;
}

const KEY = PREFS_KEY;
/** 3 automatic "lanjut" in a row at most: each one starts a new run that can spend a full token budget unattended. */
export const AUTO_CONTINUE_DEFAULT = 3;
export const DEFAULT_PREFS: Prefs = Object.freeze({
  theme: "system", locale: "id", effort: "medium", tokenBudget: "auto", delegation: "auto", pinned: [], autoContinue: AUTO_CONTINUE_DEFAULT, approvalMode: "ask",
  compactShellOutput: true, autoPitfallMemory: true, dreamingEnabled: false,
});

const listeners = new Set<() => void>();
let current: Prefs | null = null;
let approvalSession = 0;

function read(): Prefs {
  if (current) return current;
  try {
    const raw = typeof window === "undefined" ? null : window.localStorage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<Prefs>) : {};
    current = sanitize(parsed);
  } catch {
    current = DEFAULT_PREFS;
  }
  return current;
}

function boolOr(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

const parseMode = (value: unknown): ApprovalMode => value === "always_allow" || value === "ask_risky" ? value : "ask";

function sanitize(value: Partial<Prefs>): Prefs {
  return {
    theme: value.theme === "light" || value.theme === "dark" ? value.theme : "system",
    locale: value.locale === "en" ? "en" : "id",
    effort: value.effort === "low" || value.effort === "high" ? value.effort : "medium",
    tokenBudget: RUN_TOKEN_BUDGETS.find((budget) => budget === value.tokenBudget) ?? "auto",
    delegation: value.delegation === "off" ? "off" : "auto",
    pinned: Array.isArray(value.pinned) ? value.pinned.filter((id): id is string => typeof id === "string").slice(0, 50) : [],
    autoContinue: autoContinueOf(value.autoContinue),
    approvalMode: parseMode(value.approvalMode),
    compactShellOutput: boolOr(value.compactShellOutput, true),
    autoPitfallMemory: boolOr(value.autoPitfallMemory, true),
    dreamingEnabled: boolOr(value.dreamingEnabled, false),
  };
}

function autoContinueOf(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) ? Math.min(10, Math.max(0, value)) : AUTO_CONTINUE_DEFAULT;
}

export function currentApprovalMode(): ApprovalMode {
  return read().approvalMode;
}

export function isAlwaysAllowEnabled(): boolean {
  return read().approvalMode === "always_allow";
}

export function approvalSessionVersion(): number { return approvalSession; }

export function resetSessionApproval(): void {
  approvalSession += 1;
  updatePrefs({ approvalMode: "ask" });
}
export function updatePrefs(patch: Partial<Prefs>): void {
  current = sanitize({ ...read(), ...patch });
  try { window.localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* storage blocked: keep in memory */ }
  applyTheme(current.theme);
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== KEY) return;
    current = null;
    applyTheme(read().theme);
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(subscribe, read, () => DEFAULT_PREFS);
}

/** `.dark` / `.light` on <html>; "system" follows prefers-color-scheme (globals.css). */
export function applyTheme(theme: Theme): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.classList.toggle("light", theme === "light");
}

export function togglePinned(id: string): void {
  const pinned = read().pinned;
  updatePrefs({ pinned: pinned.includes(id) ? pinned.filter((value) => value !== id) : [id, ...pinned] });
}
