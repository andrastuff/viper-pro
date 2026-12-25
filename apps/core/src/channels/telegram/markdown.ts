import { chunks } from "./format.js";
import { alignedTable } from "./table.js";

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
// Bold/italic accept whitespace just inside the markers, because models write "** tebal **" and "**tebal **"
// constantly; without it the asterisks reached the user as literal text (measured 2026-12-17).
const INLINE = new RegExp([
  "`([^`\\n]+)`",
  "\\[([^\\]\\n]+)\\]\\((https?:\\/\\/[^\\s)]+)\\)",
  "\\*\\*\\*([\\s\\S]+?)\\*\\*\\*",
  "\\*\\*([\\s\\S]+?)\\*\\*",
  "__([\\s\\S]+?)__",
  "~~([\\s\\S]+?)~~",
  "(?<![*\\w])\\*(?=[^\\s*])([^*\\n]+?)(?<=[^\\s*])\\*(?![*\\w])",
  "(?<![_\\w])_(?=[^\\s_])([^_\\n]+?)(?<=[^\\s_])_(?![_\\w])",
].join("|"), "g");
const STYLES: readonly (readonly [number, string])[] = [[4, "bold+italic"], [5, "bold"], [6, "bold"], [7, "strikethrough"], [8, "italic"], [9, "italic"]];

function inline(src: string, b: Builder) {
  let last = 0;
  for (const match of src.matchAll(INLINE)) {
    b.add(dropStrayMarkers(src.slice(last, match.index)));
    last = match.index + match[0].length;
    wrap(match, b);
  }
  // Applied to the unmatched spans only, while positions are still being written: cleaning the finished text would shift
  // every entity offset and land formatting on the wrong characters.
  b.add(dropStrayMarkers(src.slice(last)));
}

function wrap(match: RegExpMatchArray, b: Builder) {
  const start = b.len;
  if (match[1] !== undefined) { b.add(match[1]); b.mark("code", start); return; }
  if (match[2] !== undefined) { inline(match[2], b); b.mark("text_link", start, { url: match[3]! }); return; }
  const [group, type] = STYLES.find(([index]) => match[index] !== undefined)!;
  // Padding inside the markers is a writing habit, not content: "** tebal **" must not keep leading/trailing spaces.
  const inner = match[group]!.replace(/^\s+|\s+$/g, "");
  if (!inner) { b.add(match[group]!); return; }
  inline(inner, b);
  // ***both*** arrives as one bold+italic span; Telegram has no combined entity, so mark the range twice.
  if (type === "bold+italic") { b.mark("bold", start); b.mark("italic", start); return; }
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
const cellsOf = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map(cell => cell.trim());

/** Too wide for a phone: each row becomes a bold title followed by "header: value" bullets. */
function tableAsList(rows: readonly (readonly string[])[], b: Builder) {
  const [head, ...body] = rows;
  body.forEach((row, index) => {
    if (index) b.add("\n\n");
    const start = b.len;
    inline(row[0]!, b);
    b.mark("bold", start);
    row.slice(1).forEach((cell, k) => {
      if (!cell) return;
      if (b.len > start) b.add("\n");
      const label = plainCell(head![k + 1]!).replace(/:\s*/g, " ").trim();
      b.add(label ? `• ${label}: ` : "• ");
      inline(cell, b);
    });
  });
}

const table: Handler = (lines, i, b) => {
  if (!lines[i]!.includes("|") || !SEPARATOR.test(lines[i + 1] ?? "")) return undefined;
  let end = i + 2;
  while (end < lines.length && lines[end]!.trim() && lines[end]!.includes("|")) end += 1;
  const source = [lines[i]!, ...lines.slice(i + 2, end)].map(cellsOf);
  const cols = Math.max(...source.map(row => row.length));
  const rows = source.map(row => Array.from({ length: cols }, (_, k) => row[k] ?? ""));
  const text = alignedTable(rows.map(row => row.map(plainCell)));
  const start = b.len;
  if (text !== undefined) { b.add(text); b.mark("pre", start); }
  else if (rows.length > 1) tableAsList(rows, b);
  else b.add(rows[0]!.map(plainCell).join(" | "));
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

/**
 * Markdown left unconsumed by INLINE means the author's markers have no partner (`**tanpa penutup`). Asterisks between
 * word characters stay (`2*3*4`, `a*b*c`), so real content is not damaged; a run used as a marker (at a word edge) is
 * dropped. Without this the user reads literal `**` in chat (observed 2026-12-17).
 */
function dropStrayMarkers(text: string): string {
  return text
    .replace(/(^|[\s(\[{])[*~]{1,3}(?=\S)/g, "$1")
    .replace(/(?<=\S)[*~]{1,3}(?=$|[\s.,;:!?)\]}])/g, "");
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

/** Splits long Markdown for Telegram. A code block cut by the limit is closed and reopened, so each part renders on its own.
 *
 * The limit applies to the RENDERED text, not to the Markdown source: table padding, bullets and entities can make the
 * rendered part much longer than the source slice (a 4000-char source was rendered to 4827 and rejected by Telegram with
 * "message is too long", retried for hours on 2026-12-21). So a rendered part that is too long is re-split from its own
 * source with a proportionally smaller size, and a single line that cannot be split is hard-cut on the rendered text.
 */
export function richChunks(markdown: string, size = LIMIT): RichPart[] {
  return splitRich(markdown, size, 0);
}

/** Telegram's hard cap per message; the rendered text must always stay below this. */
export const HARD_LIMIT = 4096;
const SHRINK_ATTEMPTS = 6;

function splitRich(markdown: string, size: number, depth: number): RichPart[] {
  let carried: string | undefined;
  const parts: RichPart[] = [];
  for (const part of chunks(markdown, size)) {
    const body = carried ? `${carried}\n${part}` : part;
    carried = openFence(body);
    const closed = carried ? `${body}\n${fenceMarker(carried)}` : body;
    const rich = { ...toRich(closed), raw: part };
    if (rich.text.length < HARD_LIMIT) { parts.push(rich); continue; }
    const sourceLength = closed.length;
    const ratio = sourceLength / rich.text.length;
    const smaller = Math.max(200, Math.floor(size * ratio * 0.95));
    if (depth < SHRINK_ATTEMPTS && smaller < size) {
      carried = undefined;
      parts.push(...splitRich(body, smaller, depth + 1));
      continue;
    }
    parts.push(...hardCut(rich));
  }
  return parts;
}

/** Last resort: a rendered part that is still too long (one huge line) is cut on the rendered text, losing formatting. */
function hardCut(rich: RichPart): RichPart[] {
  const text = rich.text;
  const out: RichPart[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + LIMIT, text.length);
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1]!)) end -= 1;
    out.push({ text: text.slice(start, end), entities: [], raw: text.slice(start, end) });
    start = end;
  }
  return out;
}
