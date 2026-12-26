"use client";

import { useEffect, useSyncExternalStore } from "react";
import { approvalSessionVersion, isAlwaysAllowEnabled, currentApprovalMode as readPrefs, updatePrefs, type ApprovalMode } from "@/lib/prefs";
import type { ApprovalView } from "@/lib/viper/types";
import { accountApi } from "./account-api";
import { readBrowserToken, standaloneAuth } from "./session";

const listeners = new Set<() => void>();
let failedSession: number | undefined;
let pending = Promise.resolve();
let changes = 0;

function accountSession() { return standaloneAuth() && readBrowserToken() === "session"; }
function stamp() { return { change: changes, session: approvalSessionVersion() }; }
function unchanged(at: ReturnType<typeof stamp>) {
  return at.change === changes && at.session === approvalSessionVersion() && accountSession();
}
function failed() { return failedSession === approvalSessionVersion(); }

function setFailure(value: boolean) {
  if (value === failed()) return;
  failedSession = value ? approvalSessionVersion() : undefined;
  listeners.forEach(listener => listener());
}

function enqueue(work: () => Promise<void>) {
  const next = pending.then(work);
  pending = next.catch(() => undefined);
  return next;
}

export function useApprovalModeSaveError() {
  return useSyncExternalStore(subscribe, failed, () => false);
}

export function useApprovalModeSync(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => { void refreshApprovalMode(); };
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [enabled]);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Explicit changes are serialized, and a late enable response can't override a newer request to ask. */
export function setApprovalMode(mode: ApprovalMode): Promise<void> {
  if (!accountSession() || mode !== "always_allow") updatePrefs({ approvalMode: mode });
  if (!accountSession()) return Promise.resolve();
  changes += 1;
  const change = stamp();
  setFailure(false);
  return enqueue(async () => {
    if (!unchanged(change)) return;
    const result = await accountApi.setApprovalMode(mode);
    if (!unchanged(change)) return;
    if (result.ok) updatePrefs({ approvalMode: result.data.mode });
    else setFailure(true);
  });
}

export function automaticApproval(view?: ApprovalView): boolean | Promise<boolean> {
  if (view && accountSession() && readPrefs() === "ask_risky") return standardApproval(view);
  if (!isAlwaysAllowEnabled()) return false;
  if (!accountSession()) return true;
  const change = stamp();
  return accountApi.approvalMode().then(result =>
    result.ok && result.data.mode === "always_allow" && unchanged(change) && isAlwaysAllowEnabled());
}

/** "Standar": core decides per action; any failure leaves the card for the user. */
function standardApproval(view: ApprovalView) {
  const change = stamp();
  return accountApi.checkApproval({ arguments: view.arguments, tool: view.proposal.tool }).then(result =>
    result.ok && result.data.auto && unchanged(change) && readPrefs() === "ask_risky");
}

/** Import the existing browser opt-in once. Core's insert-if-absent protects an account choice made on another device. */
export function refreshApprovalMode(): Promise<void> {
  if (!accountSession() || failed()) return Promise.resolve();
  const change = stamp();
  return enqueue(async () => {
    if (!unchanged(change) || failed()) return;
    const status = await accountApi.approvalMode();
    if (!status.ok || !unchanged(change)) return;
    const migrate = !status.data.configured && isAlwaysAllowEnabled();
    const result = migrate ? await accountApi.setApprovalMode("always_allow", true) : status;
    if (!unchanged(change)) return;
    if (result.ok) updatePrefs({ approvalMode: result.data.mode });
    else setFailure(true);
  });
}
