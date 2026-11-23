import type { ToolActivity } from "@/lib/chat/types";
import { isDownloadUrl } from "@/lib/chat/downloads";

export interface BrowserScreenshotData {
  readonly url: string;
  readonly path: string;
  readonly fullPage: boolean;
  readonly downloadUrl?: string;
  readonly vision?: string;
  readonly selector?: string;
  readonly title?: string;
  /** Set by core when the screenshot exists but could not be published for viewing. */
  readonly downloadError?: string;
}

export interface BrowserHandoverData {
  readonly url: string;
  readonly reason: "login_required" | "captcha_detected" | "mfa_required" | "bot_verification";
  readonly message?: string;
  readonly sessionId?: string;
  readonly status?: string;
}

function parseRecord(val: unknown): Record<string, unknown> {
  return val !== null && typeof val === "object" && !Array.isArray(val) ? (val as Record<string, unknown>) : {};
}

function findDownloadUrl(data: Record<string, unknown>): string | undefined {
  const direct = data.downloadUrl;
  if (typeof direct === "string" && isDownloadUrl(direct)) return direct;
  const list = data.downloads;
  if (!Array.isArray(list) || list.length === 0) return undefined;
  const first = parseRecord(list[0]);
  return typeof first.downloadUrl === "string" && isDownloadUrl(first.downloadUrl) ? first.downloadUrl : undefined;
}

function pickString(primary: unknown, fallback: unknown, defaultValue = ""): string {
  if (typeof primary === "string") return primary;
  if (typeof fallback === "string") return fallback;
  return defaultValue;
}

function optString(val: unknown): string | undefined {
  return typeof val === "string" ? val : undefined;
}

export function extractScreenshotData(tool: ToolActivity): BrowserScreenshotData | null {
  const data = parseRecord(tool.resultData);
  const args = parseRecord(tool.arguments);
  // Only screenshot tools (browser_screenshot, browser_session_screenshot). A `path` alone proves nothing: every file
  // tool has one, and treating them as screenshots filled the chat with empty "Preparing screenshot..." cards.
  if (!/screenshot/i.test(tool.name)) return null;
  const path = pickString(data.path, args.path, "");

  return {
    url: pickString(data.url, args.url, "https://browser-session"),
    path,
    fullPage: Boolean(data.fullPage || args.fullPage),
    downloadUrl: findDownloadUrl(data),
    vision: optString(data.vision),
    selector: optString(args.selector),
    downloadError: optString(data.downloadError),
  };
}

function parseHandoverReason(raw: string): BrowserHandoverData["reason"] {
  if (/captcha/i.test(raw)) return "captcha_detected";
  if (/mfa|2fa|otp/i.test(raw)) return "mfa_required";
  if (/bot/i.test(raw)) return "bot_verification";
  return "login_required";
}

function isHandoverCandidate(name: string, data: Record<string, unknown>): boolean {
  return /handover/i.test(name) || data.handoverRequired === true;
}

export function extractHandoverData(tool: ToolActivity): BrowserHandoverData | null {
  const data = parseRecord(tool.resultData);
  if (!isHandoverCandidate(tool.name, data)) return null;

  const args = parseRecord(tool.arguments);
  const rawReason = String(data.reason || args.reason || "login_required");
  return {
    url: pickString(data.url, args.url, ""),
    reason: parseHandoverReason(rawReason),
    message: optString(data.message || args.message),
    sessionId: optString(data.sessionId),
    status: optString(data.status),
  };
}
