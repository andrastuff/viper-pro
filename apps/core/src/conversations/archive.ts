import { redactSecrets as redactRegisteredSecrets } from "../browser/secrets/redact.js";
import { defuseMarkers } from "../runtime/trusted-markers.js";
import { redactSecrets } from "./text.js";

/** 2,000 took ten calls for an 18 KB result. PAGE_BYTES keeps a page under the 12,288-byte tool display limit after JSON escaping. */
export const PAGE_CHARS = 8000;
const PAGE_BYTES = 10_000;
const SENSITIVE_KEY = /(?:api[_-]?key|password|passwd|pwd|secret|credential|private[_-]?key|token|authorization|cookie)/i;

export const sanitizeArchiveText = (text: string) => defuseMarkers(redactSecrets(redactRegisteredSecrets(text)));
/**
 * Reading a chat returns what its owner typed unmasked, so a credential they shared can be used later (owner decision,
 * 2026-12-30). Assistant text, tool output, search snippets and chat lists stay masked; browser vault secrets always do.
 */
export const readableProse = (role: unknown, text: string) =>
  role === "user" ? defuseMarkers(redactRegisteredSecrets(text)) : sanitizeArchiveText(text);

export function renderArchiveJson(data: unknown): string {
  return JSON.stringify(data, (key, value: unknown) => {
    if (typeof value !== "string") return value;
    if (SENSITIVE_KEY.test(key)) return "[REDACTED]";
    return sanitizeArchiveText(value);
  }) ?? "";
}

function blockText(block: unknown, includeMediaPlaceholders: boolean): string {
  if (!block || typeof block !== "object") return "";
  const { type, text, data } = block as Record<string, unknown>;
  if (type === "text" && typeof text === "string") return text;
  if (type === "json") return renderArchiveJson(data);
  if (includeMediaPlaceholders && (type === "image" || type === "audio")) return `[${type} omitted in text recall]`;
  return "";
}

export function renderArchiveBlocks(blocks: unknown[], includeMediaPlaceholders = true, role?: unknown): string {
  const sections: string[] = [];
  let plain: string[] = [];
  for (const block of blocks) {
    const text = blockText(block, includeMediaPlaceholders);
    if (!text) continue;
    if (Reflect.get(block as object, "type") === "text") {
      plain.push(text);
      continue;
    }
    if (plain.length) sections.push(readableProse(role, plain.join("\n")));
    sections.push(text);
    plain = [];
  }
  if (plain.length) sections.push(readableProse(role, plain.join("\n")));
  return sections.join("\n");
}

function safeParseJson(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  try { return JSON.parse(raw) as unknown; } catch { return undefined; }
}

/** Redact and defuse forged markers before paging, including secrets that span the page boundary. */
export function archivedMessage(content: unknown, offset: number, toolCalls?: unknown, role?: unknown) {
  const blocks = safeParseJson(content);
  const calls = safeParseJson(toolCalls);
  const parts = Array.isArray(blocks) ? renderArchiveBlocks(blocks, true, role) : "";
  const text = Array.isArray(calls) && calls.length
    ? [parts, renderArchiveJson({ toolCalls: calls })].filter(Boolean).join("\n")
    : parts;
  const end = offset + PAGE_CHARS;
  let page = "", index = 0, bytes = 0;
  for (const point of text) {
    if (index >= offset) {
      bytes += Buffer.byteLength(JSON.stringify(point)) - 2;
      if (index === end || bytes > PAGE_BYTES) return { text: page, nextOffset: index };
      page += point;
    }
    index++;
  }
  return { text: page, nextOffset: null };
}
