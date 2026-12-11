import { chunks } from "./format.js";

/** Markdown (as models write it) -> plain text + Telegram entities. No parse_mode, so nothing needs escaping. */
export interface OutEntity {
  readonly type: string;
  readonly offset: number;
  readonly length: number;
  readonly url?: string;
  readonly language?: string;
}
export interface Rich { readonly text: string; readonly entities: readonly OutEntity[] }
export interface RichPart extends Rich { /** The source Markdown of this part, for the plain-text fallback. */ readonly raw: string }

const MAX_ENTITIES = 100; // Telegram ignores entities beyond 100 per message
const LIMIT = 4000;

class Builder {
  text = "";
  readonly entities: OutEntity[] = [];
  get len() { return this.text.length; }
  add(value: string) { this.text += value; }
  mark(type: string, start: number, extra: { url?: string; language?: string } = {}) {
    if (this.len > start) this.entities.push({ type, offset: start, length: this.len - start, ...extra });
  }
  sorted() { return [...this.entities].sort((a, b) => a.offset - b.offset || b.length - a.length).slice(0, MAX_ENTITIES); }
}

// 1 code | 2,3 link | 4 **bold** | 5 __bold__ | 6 ~~strike~~ | 7 *italic* | 8 _italic_ (snake_case and 2*3*4 stay untouched)
const INLINE = new RegExp([
  "`([^`\\n]+)`",
  "\\[([^\\]\\n]+)\\]\\((https?:\\/\\/[^\\s)]+)\\)",
  "\\*\\*(?=\\S)([\\s\\S]+?)(?<=\\S)\\*\\*",
  "__(?=\\S)([\\s\\S]+?)(?<=\\S)__",
  "~~(?=\\S)([\\s\\S]+?)(?<=\\S)~~",
  "(?<![*\\w])\\*(?=[^\\s*])([^*\\n]+?)(?<=[^\\s*])\\*(?![*\\w])",
  "(?<![_\\w])_(?=[^\\s_])([^_\\n]+?)(?<=[^\\s_])_(?![_\\w])",
].join("|"), "g");
const STYLES: readonly (readonly [number, string])[] = [[4, "bold"], [5, "bold"], [6, "strikethrough"], [7, "italic"], [8, "italic"]];

function inline(src: string, b: Builder) {
  let last = 0;
  for (const match of src.matchAll(INLINE)) {
    b.add(src.slice(last, match.index));
    last = match.index + match[0].length;
    wrap(match, b);
  }
  b.add(src.slice(last));
}

function wrap(match: RegExpMatchArray, b: Builder) {
  const start = b.len;
  if (match[1] !== undefined) { b.add(match[1]); b.mark("code", start); return; }
  if (match[2] !== undefined) { inline(match[2], b); b.mark("text_link", start, { url: match[3]! }); return; }
  const [group, type] = STYLES.find(([index]) => match[index] !== undefined)!;
  inline(match[group]!, b);
  b.mark(type, start);
}

type Handler = (lines: readonly string[], i: number, b: Builder) => number | undefined;
const FENCE = /^\s{0,3}(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
const SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const HEADING = /^\s{0,3}#{1,6}\s+(.+?)(?:\s+#+)?\s*$/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>/;
const BULLET = /^(\s*)[-*+]\s+(.*)$/;
const ORDERED = /^(\s*)(\d{1,3})[.)]\s+(.*)$/;

const blank: Handler = (lines, i) => {
  if (lines[i]!.trim()) return undefined;
  let end = i;
  while (end < lines.length && !lines[end]!.trim()) end += 1;
  return end;
};

const fence: Handler = (lines, i, b) => {
  const open = FENCE.exec(lines[i]!);
  if (!open) return undefined;
  const marker = open[1]!;
  let end = i + 1;
  while (end < lines.length && !closesFence(lines[end]!, marker)) end += 1;
  const start = b.len;
  b.add(lines.slice(i + 1, end).join("\n"));
  b.mark("pre", start, open[2] ? { language: open[2] } : {});
  return Math.min(end + 1, lines.length);
};

function closesFence(line: string, marker: string) {
  const trimmed = line.trim();
  return trimmed.length >= marker.length && trimmed === marker[0]!.repeat(trimmed.length);
}

const plainCell = (cell: string) => cell.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/`|\*\*|__|~~/g, "").trim();
const cellsOf = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map(plainCell);

const table: Handler = (lines, i, b) => {
  if (!lines[i]!.includes("|") || !SEPARATOR.test(lines[i + 1] ?? "")) return undefined;
  let end = i + 2;
  while (end < lines.length && lines[end]!.trim() && lines[end]!.includes("|")) end += 1;
  const rows = [lines[i]!, ...lines.slice(i + 2, end)].map(cellsOf);
  const cols = Math.max(...rows.map(row => row.length));
  const widths = Array.from({ length: cols }, (_, k) => Math.max(1, ...rows.map(row => (row[k] ?? "").length)));
  const format = (row: string[]) => widths.map((width, k) => (row[k] ?? "").padEnd(width)).join(" │ ").trimEnd();
  const rule = widths.map(width => "─".repeat(width)).join("─┼─");
  const start = b.len;
  b.add([format(rows[0]!), rule, ...rows.slice(1).map(format)].join("\n"));
  b.mark("pre", start);
  return end;
};

const heading: Handler = (lines, i, b) => {
  const match = HEADING.exec(lines[i]!);
  if (!match) return undefined;
  const start = b.len;
  inline(match[1]!, b);
  b.mark("bold", start);
  return i + 1;
};

const rule: Handler = (lines, i, b) => {
  if (!RULE.test(lines[i]!)) return undefined;
  b.add("────────────");
  return i + 1;
};

const quote: Handler = (lines, i, b) => {
  if (!QUOTE.test(lines[i]!)) return undefined;
  let end = i;
  const start = b.len;
  while (end < lines.length && QUOTE.test(lines[end]!)) {
    if (end > i) b.add("\n");
    inline(lines[end]!.replace(/^\s{0,3}>\s?/, ""), b);
    end += 1;
  }
  b.mark("blockquote", start);
  return end;
};

const depth = (space: string) => Math.floor(space.replace(/\t/g, "  ").length / 2);

const bullet: Handler = (lines, i, b) => {
  const match = BULLET.exec(lines[i]!);
  if (!match) return undefined;
  const level = depth(match[1]!);
  b.add(`${"  ".repeat(level)}${level ? "◦" : "•"} `);
  inline(match[2]!, b);
  return i + 1;
};

const ordered: Handler = (lines, i, b) => {
  const match = ORDERED.exec(lines[i]!);
  if (!match) return undefined;
  b.add(`${"  ".repeat(depth(match[1]!))}${match[2]}. `);
  inline(match[3]!, b);
  return i + 1;
};

const HANDLERS: readonly Handler[] = [blank, fence, table, heading, rule, quote, bullet, ordered];

function step(lines: readonly string[], i: number, b: Builder): number {
  for (const handler of HANDLERS) {
    const next = handler(lines, i, b);
    if (next !== undefined) return next;
  }
  inline(lines[i]!, b);
  return i + 1;
}

export function toRich(markdown: string): Rich {
  const lines = markdown.replace(/\r\n?/g, "\n").trim().split("\n");
  const b = new Builder();
  for (let i = 0; i < lines.length;) {
    i = step(lines, i, b);
    if (i < lines.length) b.add("\n");
  }
  return { text: b.text, entities: b.sorted() };
}

/** The fence still open at the end of `text` (its opening line), if any. */
function openFence(text: string): string | undefined {
  let open: string | undefined;
  for (const line of text.split("\n")) {
    if (open) { if (closesFence(line, fenceMarker(open))) open = undefined; }
    else if (FENCE.test(line)) open = line.trim();
  }
  return open;
}
const fenceMarker = (opener: string) => /^[`~]{3,}/.exec(opener)![0];

/** Splits long Markdown for Telegram. A code block cut by the limit is closed and reopened, so each part renders on its own. */
export function richChunks(markdown: string, size = LIMIT): RichPart[] {
  let carried: string | undefined;
  return chunks(markdown, size).map(part => {
    const body = carried ? `${carried}\n${part}` : part;
    carried = openFence(body);
    const closed = carried ? `${body}\n${fenceMarker(carried)}` : body;
    return { ...toRich(closed), raw: part };
  });
}
