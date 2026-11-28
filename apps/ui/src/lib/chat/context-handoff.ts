"use client";

import * as React from "react";
import type { ChatMessage } from "./types";
import type { ModelCatalogResponse } from "@/lib/viper/types";

const SYSTEM_PROMPT_OVERHEAD_TOKENS = 1200;
const MAX_SUMMARY_CHARS = 3200;

const PROVIDER_DEFAULT_WINDOWS: Readonly<Record<string, number>> = {
  anthropic: 200_000,
  gemini: 1_000_000,
  qwen: 131_072,
  openai: 128_000,
  chatgpt: 200_000,
};

const FAMILY_WINDOWS: readonly [RegExp, number][] = [
  [/image|nano-banana/i, 65_536],
  [/^gemini-/i, 1_000_000],
  [/^claude-/i, 200_000],
  [/^(?:o1|o3|o4)(?:$|-)/i, 200_000],
  [/^gpt-(?:4o|4\.1)/i, 128_000],
  [/^gpt-(?:5|6)/i, 200_000],
  [/^(?:deepseek|qwen3|qwen-plus|qwen-turbo)/i, 131_072],
  [/^qwen-max/i, 65_536],
];

const DEFAULT_WINDOW = 65_536;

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

function fallbackWindow(provider: string, model: string): number {
  const normalized = provider.trim().toLowerCase();
  const matched = FAMILY_WINDOWS.find(([pattern]) => pattern.test(model));
  if (matched) return matched[1];
  return PROVIDER_DEFAULT_WINDOWS[normalized] ?? DEFAULT_WINDOW;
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
  return fallbackWindow(normalized, model);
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

function compactMessageText(raw: string, maxChars: number): string {
  const withoutNestedHandoff = raw.replace(/^\[KONTEKS LANJUTAN\]\n[\s\S]*?\n\[\/KONTEKS LANJUTAN\]\s*/i, "");
  const cleaned = redactSecrets(withoutNestedHandoff.replace(/```[\s\S]*?```/g, "[kode/output diringkas]").replace(/\s+\n/g, "\n")).trim();
  if (cleaned.length <= maxChars) return cleaned;
  const slice = cleaned.slice(0, maxChars - 1);
  const lastSpace = slice.lastIndexOf(" ");
  const bounded = lastSpace > maxChars - 60 ? slice.slice(0, lastSpace) : slice;
  return `${bounded.trimEnd()}…`;
}

function formatToolLabel(tool: ChatMessage["tools"][number]): string {
  const args = tool.arguments;
  const rawPath = args ? (args.path ?? args.Path ?? args.file) : undefined;
  return typeof rawPath === "string" && rawPath.trim() ? `${tool.name}(${rawPath.trim()})` : tool.name;
}

function collectRecentFilesAndTools(messages: readonly ChatMessage[]): string[] {
  const seen = new Set<string>();
  for (const m of messages.slice(-10)) {
    for (const tool of m.tools) {
      seen.add(formatToolLabel(tool));
      if (seen.size >= 10) return [...seen];
    }
  }
  return [...seen];
}

function selectUserAndAssistant(messages: readonly ChatMessage[]) {
  const users = messages.filter((m) => m.role === "user" && m.text.trim().length > 0);
  const assistants = messages.filter((m) => m.role === "assistant" && m.text.trim().length > 0);
  return {
    recentUsers: users.slice(-3),
    recentAssistants: assistants.slice(-2),
  };
}

/**
 * Builds a concise, zero-LLM-cost structured handoff brief (~<=800 tokens)
 * so a fresh conversation immediately understands recent context and decisions.
 */
export function buildHandoffSummary(input: {
  readonly conversationId: string | null;
  readonly messages: readonly ChatMessage[];
}): string {
  const { conversationId, messages } = input;
  const { recentUsers, recentAssistants } = selectUserAndAssistant(messages);
  const tools = collectRecentFilesAndTools(messages);

  const lines: string[] = [
    conversationId
      ? `Sesi sebelumnya: ${conversationId} (${messages.length} pesan; conversation_read tersedia jika perlu detail penuh).`
      : `Ringkasan sesi sebelumnya (${messages.length} pesan).`,
  ];

  if (recentUsers.length > 0) {
    lines.push("Permintaan terakhir pengguna:");
    for (const u of recentUsers) {
      const text = compactMessageText(u.text, 300);
      if (text) lines.push(`- ${text}`);
    }
  }
  if (recentAssistants.length > 0) {
    lines.push("Ringkasan status terakhir:");
    for (const a of recentAssistants) {
      const text = compactMessageText(a.text, 520);
      if (text) lines.push(`- ${text}`);
    }
  }
  if (tools.length > 0) {
    lines.push(`File / tool aktif: ${tools.join(", ")}`);
  }

  const joined = lines.join("\n");
  return joined.length <= MAX_SUMMARY_CHARS ? joined : `${joined.slice(0, MAX_SUMMARY_CHARS - 1).trimEnd()}…`;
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

const HANDOFF_TITLE_RE = /^\[KONTEKS LANJUTAN\]\s*(?:[\s\S]*?\[\/KONTEKS LANJUTAN\]\s*)?/i;

/**
 * Chat titles come from the first prompt. A chat continued from another one starts with the handoff brief, which
 * must not become its title: show the user's own request, or a plain label when the title only holds the brief
 * (cut off before its closing tag).
 */
export function displayTitle(title: string, fallback = "Obrolan lanjutan"): string {
  if (!/^\[KONTEKS LANJUTAN\]/i.test(title)) return title;
  const closed = /\[\/KONTEKS LANJUTAN\]/i.test(title);
  const rest = closed ? title.replace(HANDOFF_TITLE_RE, "").trim() : "";
  return rest || fallback;
}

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
  const reqIdx = lines.findIndex((line) => /^Permintaan terakhir pengguna:/i.test(line));
  if (reqIdx >= 0) {
    const bullet = lines.slice(reqIdx + 1).find((line) => line.startsWith("- "));
    if (bullet) return bullet.slice(2).trim();
  }
  return "";
}
