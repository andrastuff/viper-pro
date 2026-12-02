import { redactSecrets as redactRegisteredSecrets } from "../browser/secrets/redact.js";
import { redactSecrets } from "./text.js";

const PAGE_CHARS = 2000;

const redact = (text: string) => redactSecrets(redactRegisteredSecrets(text));

function renderJson(data: unknown): string {
  return JSON.stringify(data, (key, value: unknown) => {
    if (typeof value !== "string") return value;
    if (/(api[_-]?key|password|secret|credential|private[_-]?key|token)/i.test(key)) return "[REDACTED]";
    return redact(value);
  }) ?? "";
}

function blockText(block: unknown): string {
  if (!block || typeof block !== "object") return "";
  const { type, text, data } = block as Record<string, unknown>;
  if (type === "text" && typeof text === "string") return text;
  if (type === "json") return renderJson(data);
  if (type === "image" || type === "audio") return `[${type} omitted in text recall]`;
  return "";
}

function renderBlocks(blocks: unknown[]): string {
  const sections: string[] = [];
  let plain: string[] = [];
  for (const block of blocks) {
    const text = blockText(block);
    if (!text) continue;
    if (Reflect.get(block as object, "type") === "text") {
      plain.push(text);
      continue;
    }
    if (plain.length) sections.push(redact(plain.join("\n")));
    sections.push(text);
    plain = [];
  }
  if (plain.length) sections.push(redact(plain.join("\n")));
  return sections.join("\n");
}

/** Redact before paging, including secrets that span the page boundary. */
export function archivedMessage(content: unknown, offset: number, toolCalls?: unknown) {
  const blocks: unknown = typeof content === "string" ? JSON.parse(content) : content;
  const calls: unknown = typeof toolCalls === "string" ? JSON.parse(toolCalls) : toolCalls;
  const parts = Array.isArray(blocks) ? renderBlocks(blocks) : "";
  const text = Array.isArray(calls) && calls.length ? [parts, renderJson({ toolCalls: calls })].filter(Boolean).join("\n") : parts;
  const end = offset + PAGE_CHARS;
  let page = "", index = 0;
  for (const point of text) {
    if (index === end) return { text: page, nextOffset: end };
    if (index >= offset) page += point;
    index++;
  }
  return { text: page, nextOffset: null };
}
