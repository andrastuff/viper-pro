import type { Message } from "viper-engine";
import { isCompactedToolText } from "./observation-dedupe.js";
import { textEntries } from "./run-context-placement.js";

/**
 * The engine's compaction keeps only a head excerpt plus "key facts" (status words, numbers of 3+ digits) and, under
 * pressure, drops even those (header only). Short `key: value` lines such as `value: 84`, `next: modules/m02.txt` or
 * `kode_akhir: LDG-24M-55` vanish completely, so a long run loses the data it read (measured 13 Dec 2026, Haiku 5.5,
 * 55-hop ledger: 47 outputs compacted at step 50, hops 1-40 lost, total unanswerable).
 *
 * This re-attaches up to MAX_FACTS such lines from the ORIGINAL output to each compacted tool message. Deterministic per
 * message, so the cached prompt prefix stays stable; bounded (~MAX_CHARS per message); the stored message is untouched.
 */
const MAX_FACTS = 8;
const MAX_LINE = 120;
const MAX_CHARS = 480;
const MAX_SCAN_LINES = 4000;
const KEY_VALUE = /^([A-Za-z_][\w.-]{0,39}):[ \t]*(\S.*)$/;
const LINE_NUMBER = /^\s*\d{1,6}\s*[|:]\s?/;
const SKIP_KEYS = new Set(["http", "https", "file", "data", "mailto"]);
const cache = new WeakMap<Message, string>();

const MAX_JSON_STRINGS = 64;
const MAX_JSON_DEPTH = 6;

function strings(value: unknown, out: string[], depth = 0): void {
  if (out.length > MAX_JSON_STRINGS || depth > MAX_JSON_DEPTH) return;
  if (typeof value === "string") { if (value.includes(":")) out.push(value); return; }
  if (Array.isArray(value)) { value.forEach(item => strings(item, out, depth + 1)); return; }
  if (value && typeof value === "object") Object.values(value).forEach(item => strings(item, out, depth + 1));
}

function messageTexts(message: Message): string[] {
  const texts: string[] = [];
  for (const block of message.content) {
    if (block.type === "text") texts.push(block.text);
    else if (block.type === "json") strings(block.data, texts);
  }
  return texts;
}

/** The kept line for one raw output line, or undefined when it is noise, a duplicate or too long. */
function factLine(raw: string, facts: readonly string[]): string | undefined {
  if (!raw.includes(":")) return undefined;
  const line = raw.replace(LINE_NUMBER, "").trim();
  if (line.length > MAX_LINE) return undefined;
  const match = KEY_VALUE.exec(line);
  if (!match) return undefined;
  if (SKIP_KEYS.has(match[1]!.toLowerCase())) return undefined;
  if (facts.includes(line)) return undefined;
  return line;
}

interface FactBudget { chars: number; scanned: number; readonly facts: string[] }

function collectFacts(texts: readonly string[], budget: FactBudget): void {
  outer: for (const text of texts) {
    // Stop slicing once the budget is full. factLine trims CR on Windows.
    for (let start = 0; start <= text.length;) {
      if (++budget.scanned > MAX_SCAN_LINES || budget.facts.length >= MAX_FACTS) break outer;
      const newline = text.indexOf("\n", start);
      const end = newline < 0 ? text.length : newline;
      const raw = text.slice(start, end);
      start = end + 1;
      const line = factLine(raw, budget.facts);
      if (line === undefined) continue;
      if (budget.chars + line.length > MAX_CHARS) break outer;
      budget.facts.push(line);
      budget.chars += line.length + 3;
    }
  }
}

/** Short `key: value` lines of a tool output, in order, without duplicates. */
export function keyValueLines(message: Message): string {
  const cached = cache.get(message);
  if (cached !== undefined) return cached;
  const facts: string[] = [];
  collectFacts(messageTexts(message), { chars: 0, scanned: 0, facts });
  const result = facts.join(" | ");
  cache.set(message, result);
  return result;
}

function compactedText(message: Message): string | undefined {
  if (message.role !== "tool") return undefined;
  const first = message.content[0];
  const text = first?.type === "text" ? first.text : "";
  return isCompactedToolText(text) ? text : undefined;
}

/**
 * The engine compacts BEFORE the projection hook runs, so the original is not in the request that compacts it. Every
 * tool output is sent whole at least once (the step right after it ran); its facts are remembered then, per message id.
 * Bounded LRU; prompt-memory-file.ts keeps the newest entries across a core restart, so old messages stay identical.
 */
const MAX_REMEMBERED = 5000;
const remembered = new Map<string, string>();
let revision = 0;

export function rememberToolFacts(messages: readonly Message[]): void {
  for (const message of messages) {
    if (message.role !== "tool" || compactedText(message) !== undefined) continue;
    const id = String(message.id);
    if (remembered.has(id)) continue;
    const facts = keyValueLines(message);
    remembered.set(id, facts);
    if (facts) revision++;
    if (remembered.size > MAX_REMEMBERED) remembered.delete(remembered.keys().next().value as string);
  }
}

export function rememberedFacts(): ReadonlyMap<string, string> { return remembered; }
export function factsRevision(): number { return revision; }
export function restoreFacts(value: unknown): void {
  for (const [id, text] of textEntries(value).slice(-MAX_REMEMBERED)) if (!remembered.has(id)) remembered.set(id, text);
}

/** Appends the kept lines to compacted tool messages; `facts` maps message id to keyValueLines of the uncompacted output. */
export function withCompactedFacts(messages: readonly Message[], facts: ReadonlyMap<string, string> = remembered): readonly Message[] {
  let changed = false;
  const next = messages.map(message => {
    const text = compactedText(message);
    if (text === undefined) return message;
    const kept = facts.get(String(message.id));
    if (!kept) return message;
    const facts2 = kept;
    const missing = facts2.split(" | ").filter(line => !text.includes(line));
    if (missing.length === 0) return message;
    changed = true;
    return { ...message, content: [...message.content, { type: "text" as const, text: `Kept lines: ${missing.join(" | ")}` }] };
  });
  return changed ? next : messages;
}

export function compactedFactsEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.VIPER_COMPACTED_FACTS?.trim().toLowerCase() !== "off";
}
