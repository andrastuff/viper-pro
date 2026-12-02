"use client";

import * as React from "react";
import type { ChatMessage } from "./types";
import type { ModelCatalogResponse } from "@/lib/viper/types";

const SYSTEM_PROMPT_OVERHEAD_TOKENS = 1200;
const MAX_SUMMARY_CHARS = 3200;

const DEFAULT_WINDOW = 1_000_000;

export interface ContextUsageStats {
  readonly usedTokens: number;
  readonly windowTokens: number;
  readonly pct: number;
  readonly severity: "normal" | "warning" | "critical";
}

export interface PendingHandoff {
  readonly sourceConversationId: string | null;
  readonly summary: string;
  readonly estimatedTokens: number;
}

function fallbackWindow(): number {
  return DEFAULT_WINDOW;
}

export function resolveModelWindow(
  provider: string,
  model: string,
  catalog: ModelCatalogResponse,
): number {
  const normalized = provider.trim().toLowerCase();
  const activeInfo = catalog.providers.find((p) => p.id.toLowerCase() === normalized)?.models.find((m) => m.id === model);
  if (activeInfo?.contextWindow !== undefined) return activeInfo.contextWindow;
  if (catalog.current.provider.toLowerCase() === normalized && catalog.current.model === model && catalog.current.contextWindow !== undefined) {
    return catalog.current.contextWindow;
  }
  return fallbackWindow();
}

export function estimateThreadTokens(messages: readonly ChatMessage[]): number {
  if (messages.length === 0) return 0;
  let chars = 0;
  for (const m of messages) {
    chars += m.text.length;
    for (const tool of m.tools) {
      chars += tool.name.length + tool.title.length + (tool.result?.length ?? 0) + JSON.stringify(tool.arguments ?? {}).length;
    }
  }
  return Math.round(chars / 4) + SYSTEM_PROMPT_OVERHEAD_TOKENS;
}

export function formatCompactTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`;
  return String(tokens);
}

export function computeContextUsage(
  messages: readonly ChatMessage[],
  provider: string,
  model: string,
  catalog: ModelCatalogResponse,
): ContextUsageStats {
  const windowTokens = resolveModelWindow(provider, model, catalog);
  const usedTokens = estimateThreadTokens(messages);
  const pct = Math.min(100, Math.round((usedTokens / Math.max(1, windowTokens)) * 100));
  const severity = pct >= 80 ? "critical" : pct >= 60 ? "warning" : "normal";
  return { usedTokens, windowTokens, pct, severity };
}

function redactSecrets(text: string): string {
  return text
    .replace(/\b(?:sk-[a-zA-Z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g, "[REDACTED]")
    .replace(/\bBearer\s+[A-Za-z0-9._-]{16,}/gi, "Bearer [REDACTED]");
}

function clipAtSentenceOrLine(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const slice = text.slice(0, maxChars).trimEnd();
  let lastSentenceEnd = -1;
  for (const match of slice.matchAll(/[.!?](?:\s|$)/g)) lastSentenceEnd = match.index + 1;
  if (lastSentenceEnd >= Math.floor(maxChars * 0.45)) return slice.slice(0, lastSentenceEnd).trimEnd();
  const lastNewline = slice.lastIndexOf("\n");
  if (lastNewline >= Math.floor(maxChars * 0.35)) return slice.slice(0, lastNewline).trimEnd();
  const lastSpace = slice.lastIndexOf(" ");
  const bounded = lastSpace > Math.floor(maxChars * 0.5) ? slice.slice(0, lastSpace) : slice;
  return bounded.replace(/[*_`]+$/, "").trimEnd();
}

function compactMessageText(raw: string, maxChars: number): string {
  const withoutNested = raw.replace(/^\[KONTEKS LANJUTAN\]\n[\s\S]*?\n\[\/KONTEKS LANJUTAN\]\s*/i, "");
  const cleaned = redactSecrets(withoutNested.replace(/```[\s\S]*?```/g, "[kode/output diringkas]").replace(/\s+\n/g, "\n")).trim();
  return clipAtSentenceOrLine(cleaned, maxChars);
}

const toolPathArg = (args?: Readonly<Record<string, unknown>>): string | undefined => {
  const raw = args ? (args.path ?? args.Path ?? args.file ?? args.out) : undefined;
  return typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
};

function collectRecentFilesAndTools(messages: readonly ChatMessage[]): string[] {
  const seen = new Set<string>();
  for (const m of messages.slice(-10)) {
    for (const tool of m.tools) {
      const p = toolPathArg(tool.arguments);
      seen.add(p ? `${tool.name}(${p})` : tool.name);
      if (seen.size >= 10) return [...seen];
    }
  }
  return [...seen];
}

function collectRecentArtifacts(messages: readonly ChatMessage[]): string[] {
  const artifacts = new Set<string>();
  for (const m of messages.slice(-12)) {
    for (const tool of m.tools) {
      const p = toolPathArg(tool.arguments);
      if (p && /(?:^|[\\/])(?:output|projects)[\\/]|\.(?:pdf|json|md|csv|txt)$/i.test(p)) artifacts.add(p);
      if (artifacts.size >= 6) return [...artifacts];
    }
  }
  return [...artifacts];
}

function collectTargets(messages: readonly ChatMessage[]): string[] {
  const targets = new Set<string>();
  const ipRe = /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g;
  for (const m of messages.slice(-8)) {
    for (const match of m.text.matchAll(ipRe)) {
      if (!match[0].startsWith("127.") && match[0] !== "0.0.0.0") targets.add(match[0]);
      if (targets.size >= 6) return [...targets];
    }
  }
  return [...targets];
}

function bulletSection(heading: string, items: readonly ChatMessage[], limit: number): string[] {
  const lines = items.map((m) => compactMessageText(m.text, limit)).filter(Boolean).map((text) => `- ${text}`);
  return lines.length > 0 ? [heading, ...lines] : [];
}

function joinWithinBudget(lines: readonly string[], maxChars: number): string {
  const out: string[] = [];
  let len = 0;
  for (const line of lines) {
    const extra = (out.length ? 1 : 0) + line.length;
    if (len + extra <= maxChars) { out.push(line); len += extra; continue; }
    if (out.length === 0 && maxChars > 40) out.push(clipAtSentenceOrLine(line, maxChars));
    break;
  }
  return out.join("\n");
}

/**
 * Builds a concise, zero-LLM-cost structured handoff brief (~<=800 tokens)
 * aligned to whole lines/sentences so a fresh conversation gets complete targets, artifacts, and open tasks.
 */
export function buildHandoffSummary(input: {
  readonly conversationId: string | null;
  readonly messages: readonly ChatMessage[];
}): string {
  const { conversationId, messages } = input;
  const users = messages.filter((m) => m.role === "user" && m.text.trim().length > 0).slice(-3);
  const assistants = messages.filter((m) => m.role === "assistant" && m.text.trim().length > 0).slice(-2);
  const tools = collectRecentFilesAndTools(messages);
  const artifacts = collectRecentArtifacts(messages);
  const targets = collectTargets(messages);
  const header = conversationId
    ? `Sesi sebelumnya: ${conversationId} (${messages.length} pesan; conversation_read tersedia jika perlu detail penuh).`
    : `Ringkasan sesi sebelumnya (${messages.length} pesan).`;
  const lines = [
    header,
    ...(targets.length ? [`Target / host aktif: ${targets.join(", ")}`] : []),
    ...(artifacts.length ? [`Artefak terbaru: ${artifacts.join(", ")}`] : []),
    ...bulletSection("Permintaan terakhir / tugas terbuka:", users, 300),
    ...bulletSection("Ringkasan status terakhir:", assistants, 520),
    ...(tools.length ? [`File / tool aktif: ${tools.join(", ")}`] : []),
  ];
  return joinWithinBudget(lines, MAX_SUMMARY_CHARS);
}

let currentHandoff: PendingHandoff | null = null;
const listeners = new Set<() => void>();
const notify = () => { for (const fn of listeners) fn(); };

export function setPendingHandoff(next: PendingHandoff | null): void {
  currentHandoff = next;
  notify();
}

export function updatePendingHandoffSummary(summary: string): void {
  if (!currentHandoff) return;
  currentHandoff = { ...currentHandoff, summary, estimatedTokens: Math.max(1, Math.round(summary.length / 4)) };
  notify();
}

export function clearPendingHandoff(): void {
  if (currentHandoff === null) return;
  currentHandoff = null;
  notify();
}

export function usePendingHandoff(): PendingHandoff | null {
  return React.useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    () => currentHandoff,
    () => null,
  );
}

export function splitToNewChat(input: {
  readonly conversationId: string | null;
  readonly messages: readonly ChatMessage[];
}): void {
  const summary = buildHandoffSummary(input);
  setPendingHandoff({
    sourceConversationId: input.conversationId,
    summary,
    estimatedTokens: Math.max(1, Math.round(summary.length / 4)),
  });
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("viper:new-chat"));
  }
}

const DEFAULT_HANDOFF_BODY = "Lanjutkan pekerjaan/pembahasan terakhir berdasarkan konteks di atas.";

export function mergeHandoffPrompt(handoff: PendingHandoff, userText: string): string {
  const body = userText.trim() || DEFAULT_HANDOFF_BODY;
  return `[KONTEKS LANJUTAN]\n${handoff.summary.trim()}\n[/KONTEKS LANJUTAN]\n\n${body}`;
}

const HANDOFF_BLOCK_RE = /^\[KONTEKS LANJUTAN\]\r?\n([\s\S]*?)\r?\n\[\/KONTEKS LANJUTAN\](?:\r?\n+([\s\S]*))?$/;

/** Splits a user message carried from split-chat into a collapsible handoff brief and the visible user prompt. */
export function splitHandoffMessage(rawText: string): { readonly handoff: string | null; readonly body: string } {
  const match = HANDOFF_BLOCK_RE.exec(rawText);
  if (!match) return { handoff: null, body: rawText };
  return {
    handoff: match[1]?.trim() || null,
    body: (match[2] ?? "").trim(),
  };
}

/** Derives a clean conversation title from a prompt or stored title, stripping any [KONTEKS LANJUTAN] wrapper. */
export function handoffConversationTitle(rawText: string): string {
  const trimmed = rawText.trim();
  if (!/^\[KONTEKS LANJUTAN\]/i.test(trimmed)) return rawText;
  const { handoff, body } = splitHandoffMessage(trimmed);
  if (handoff !== null) {
    if (body && body !== DEFAULT_HANDOFF_BODY) return body;
    const topic = extractHandoffTopic(handoff);
    return topic || "Percakapan";
  }
  const stripped = trimmed.replace(/^\[KONTEKS LANJUTAN\]\s*/i, "").trim();
  if (!stripped || /^(?:Sesi sebelumnya|Sumber sesi|Ringkasan sesi sebelumnya)\b/i.test(stripped)) {
    return "Percakapan";
  }
  return stripped;
}

function extractHandoffTopic(handoff: string): string {
  const lines = handoff.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const finalTopic = lines.find((line) => /^Topik final:/i.test(line));
  if (finalTopic) return finalTopic.replace(/^Topik final:\s*/i, "").trim();
  const reqIdx = lines.findIndex((line) => /^Permintaan terakhir(?:\s+pengguna|\s*\/\s*tugas terbuka)?:/i.test(line));
  if (reqIdx >= 0) {
    const bullet = lines.slice(reqIdx + 1).find((line) => line.startsWith("- "));
    if (bullet) return bullet.slice(2).trim();
  }
  return "";
}
