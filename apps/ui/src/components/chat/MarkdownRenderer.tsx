import * as React from "react";
import { Check } from "lucide-react";
import { markdownImage } from "./MarkdownArtifacts";
import { CalloutBlock, CollapsibleDetails, InlineCodePill, renderCodeFence, type CalloutKind } from "./MarkdownBlocks";

interface MarkdownRendererProps {
  readonly content: string;
}

export function MarkdownRenderer({ content }: MarkdownRendererProps) {
  const blocks = React.useMemo(() => parseBlocks(content), [content]);
  return <div className="min-w-0 space-y-2.5 [overflow-wrap:anywhere]">{blocks}</div>; // size/leading inherit from the message
}

type Parsed = { readonly node: React.ReactNode; readonly nextIndex: number };

function parseBlocks(markdown: string): React.ReactNode[] {
  const lines = markdown.split("\n");
  const nodes: React.ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    if ((lines[i] ?? "").trim() === "") { i++; continue; }
    const { node, nextIndex } = parseBlock(lines, i);
    nodes.push(node);
    i = nextIndex;
  }
  return nodes;
}

const BLOCK_MATCHERS: readonly {
  readonly test: (line: string, trimmed: string) => boolean;
  readonly run: (lines: string[], i: number, line: string, trimmed: string) => Parsed;
}[] = [
  { test: (_l, t) => /^(-{3,}|\*{3,}|_{3,})$/.test(t), run: (_ls, i) => ({ node: <hr key={`hr-${i}`} className="my-4 border-border" />, nextIndex: i + 1 }) },
  { test: (l) => l.startsWith("```"), run: (ls, i) => parseCodeBlock(ls, i) },
  { test: (_l, t) => /^<details\b/i.test(t), run: (ls, i) => parseDetailsBlock(ls, i) },
  { test: (_l, t) => /^>\s?/.test(t), run: (ls, i) => parseQuoteOrCallout(ls, i) },
  { test: (_l, t) => t.startsWith("|") && t.endsWith("|"), run: (ls, i) => parseTable(ls, i) },
  { test: (l) => /^#{1,3}\s/.test(l), run: (_ls, i, l) => ({ node: parseHeading(l, i), nextIndex: i + 1 }) },
  { test: (_l, t) => /^[-*]\s+\[[ xX]\]\s/.test(t), run: (ls, i) => parseTaskList(ls, i) },
  { test: (_l, t) => /^\d+\.\s/.test(t), run: (ls, i) => parseOrderedList(ls, i) },
  { test: (_l, t) => /^[-*]\s/.test(t), run: (ls, i) => parseUnorderedList(ls, i) },
];

/** One block starting at `i`: rule, code, details, quote/callout, table, heading, lists or a paragraph. */
function parseBlock(lines: string[], i: number): Parsed {
  const line = lines[i] ?? "";
  const trimmed = line.trim();
  const image = markdownImage(trimmed, `img-${i}`);
  if (image) return { node: image, nextIndex: i + 1 };
  const hit = BLOCK_MATCHERS.find((m) => m.test(line, trimmed));
  return hit ? hit.run(lines, i, line, trimmed) : { node: <p key={`p-${i}`}>{renderInline(line)}</p>, nextIndex: i + 1 };
}

function parseHeading(line: string, index: number): React.ReactNode {
  if (line.startsWith("### ")) {
    return <h3 key={`h3-${index}`} className="pt-1 text-[1.04em] leading-snug font-semibold tracking-tight text-foreground first:pt-0">{renderInline(line.slice(4))}</h3>;
  }
  if (line.startsWith("## ")) {
    return <h2 key={`h2-${index}`} className="pt-2 text-[1.18em] leading-snug font-semibold tracking-tight text-foreground first:pt-0">{renderInline(line.slice(3))}</h2>;
  }
  return <h1 key={`h1-${index}`} className="pt-2 text-[1.32em] leading-tight font-semibold tracking-tight text-foreground first:pt-0">{renderInline(line.slice(2))}</h1>;
}

function parseCodeBlock(lines: string[], start: number): { node: React.ReactNode; nextIndex: number } {
  let end = start + 1;
  const lang = (lines[start] ?? "").slice(3).trim().toLowerCase();
  const codeLines: string[] = [];
  while (end < lines.length && !lines[end]?.startsWith("```")) {
    codeLines.push(lines[end] ?? "");
    end++;
  }
  const nextIndex = end < lines.length ? end + 1 : end;
  return { node: renderCodeFence(codeLines.join("\n"), lang, start), nextIndex };
}

function parseQuoteOrCallout(lines: string[], start: number): Parsed {
  const inner: string[] = [];
  let end = start;
  while (end < lines.length && /^>\s?/.test((lines[end] ?? "").trim())) {
    inner.push((lines[end] ?? "").trim().replace(/^>\s?/, ""));
    end++;
  }
  const tag = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i.exec(inner[0]?.trim() ?? "");
  if (tag) {
    const kind = tag[1]!.toLowerCase() as CalloutKind;
    const rest = [tag[2] ?? "", ...inner.slice(1)].filter((v, idx) => idx > 0 || v.length > 0).join("\n");
    return {
      node: <CalloutBlock key={`callout-${start}`} kind={kind}>{parseBlocks(rest)}</CalloutBlock>,
      nextIndex: end,
    };
  }
  return {
    node: (
      <blockquote key={`quote-${start}`} className="my-2 rounded-r-lg border-l-2 border-[var(--brand-viper)]/60 bg-muted/35 px-3.5 py-2 text-foreground/85">
        <div className="space-y-1.5">{parseBlocks(inner.join("\n"))}</div>
      </blockquote>
    ),
    nextIndex: end,
  };
}

function parseDetailsBlock(lines: string[], start: number): Parsed {
  let end = start + 1;
  const body: string[] = [];
  let summary = "Detail";
  while (end < lines.length && !/^<\/details>/i.test((lines[end] ?? "").trim())) {
    const raw = lines[end] ?? "";
    const sumMatch = /^<summary\b[^>]*>(.*?)<\/summary>$/i.exec(raw.trim());
    if (sumMatch?.[1]) summary = sumMatch[1].trim();
    else body.push(raw);
    end++;
  }
  const nextIndex = end < lines.length ? end + 1 : end;
  return {
    node: <CollapsibleDetails key={`details-${start}`} summary={summary}>{parseBlocks(body.join("\n"))}</CollapsibleDetails>,
    nextIndex,
  };
}

function parseTaskList(lines: string[], start: number): Parsed {
  const items: { readonly checked: boolean; readonly text: string }[] = [];
  let end = start;
  while (end < lines.length) {
    const m = /^[-*]\s+\[([ xX])\]\s+(.*)$/.exec((lines[end] ?? "").trim());
    if (!m) break;
    items.push({ checked: m[1]!.toLowerCase() === "x", text: m[2] ?? "" });
    end++;
  }
  const node = (
    <ul key={`task-${start}`} className="space-y-1.5 pl-1">
      {items.map((item, idx) => (
        <li key={idx} className="flex items-start gap-2">
          {item.checked ? (
            <span aria-label="Selesai" className="mt-1 flex size-4 shrink-0 items-center justify-center rounded-[5px] bg-emerald-600 text-white shadow-2xs dark:bg-emerald-500">
              <Check className="size-2.5" strokeWidth={3} />
            </span>
          ) : (
            <span aria-label="Belum selesai" className="mt-1 size-4 shrink-0 rounded-[5px] border border-border/90 bg-background/70" />
          )}
          <span className={item.checked ? "text-foreground/85" : "text-foreground"}>{renderInline(item.text)}</span>
        </li>
      ))}
    </ul>
  );
  return { node, nextIndex: end };
}

function parseTable(lines: string[], start: number): { node: React.ReactNode; nextIndex: number } {
  const tableLines: string[] = [];
  let end = start;
  while (end < lines.length && lines[end]?.trim().startsWith("|") && lines[end]?.trim().endsWith("|")) {
    tableLines.push(lines[end]?.trim() ?? "");
    end++;
  }
  const header = tableLines[0] ? splitTableRow(tableLines[0]) : [];
  const align = splitTableRow(tableLines[1] ?? "").map(tableAlignment);
  const bodyRows = tableLines.slice(2).map(splitTableRow);

  const node = (
    <div key={`table-${start}`} tabIndex={0} className="@container/table max-w-full overflow-x-auto rounded-xl border border-border bg-card outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <table className="w-full border-collapse text-left text-[13px] leading-5 tabular-nums @xs/table:text-sm">
        <thead className="border-b border-border bg-muted/75 text-[13px] text-foreground">
          <tr>
            {header.map((col, idx) => (
              <th key={idx} scope="col" className={`px-2 py-2 font-semibold whitespace-nowrap @xs/table:px-3 ${align[idx] ?? ""}`}>
                {renderInline(col)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">
          {bodyRows.map((row, rIdx) => (
            <tr key={rIdx} className="hover:bg-muted/30 transition-colors">
              {row.map((cell, cIdx) => (
                <td key={cIdx} className={`px-2 py-2 align-top @xs/table:px-3 [overflow-wrap:break-word] ${align[cIdx] ?? ""}`}>
                  {renderInline(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  return { node, nextIndex: end };
}

function tableAlignment(separator: string) {
  if (separator.startsWith(":") && separator.endsWith(":")) return "text-center";
  return separator.endsWith(":") ? "text-right" : "text-left";
}

function splitTableRow(row: string): string[] {
  return row
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => c.trim());
}

const isNumbered = (line: string | undefined) => /^\d+\.\s/.test(line?.trim() ?? "");

/** Index of the next numbered item after blank lines, or -1 (the list ends). */
function nextNumbered(lines: string[], from: number): number {
  let next = from;
  while (next < lines.length && (lines[next] ?? "").trim() === "") next++;
  return next > from && isNumbered(lines[next]) ? next : -1;
}

/** Numbered list; items separated by blank lines stay one list (models often write "1.", blank, "2."), numbering kept. */
function parseOrderedList(lines: string[], start: number): { node: React.ReactNode; nextIndex: number } {
  const items: string[] = [];
  let end = start;
  while (end < lines.length) {
    if (!isNumbered(lines[end])) {
      const next = nextNumbered(lines, end);
      if (next < 0) break;
      end = next;
    }
    items.push((lines[end] ?? "").trim().replace(/^\d+\.\s/, ""));
    end++;
  }
  const first = Number(/^(\d+)\./.exec((lines[start] ?? "").trim())?.[1] ?? 1);
  const node = (
    <ol key={`ol-${start}`} start={first} className="list-decimal space-y-1 pl-5 marker:font-medium marker:text-muted-foreground">
      {items.map((item, idx) => <li key={idx} className="pl-1">{renderInline(item)}</li>)}
    </ol>
  );
  return { node, nextIndex: end };
}

function parseUnorderedList(lines: string[], start: number): { node: React.ReactNode; nextIndex: number } {
  const items: string[] = [];
  let end = start;
  while (end < lines.length && /^[-*]\s/.test(lines[end]?.trim() ?? "")) {
    items.push((lines[end]?.trim() ?? "").replace(/^[-*]\s/, ""));
    end++;
  }
  const node = (
    <ul key={`ul-${start}`} className="list-disc space-y-1 pl-5 marker:text-muted-foreground">
      {items.map((item, idx) => (
        <li key={idx} className="pl-1">{renderInline(item)}</li>
      ))}
    </ul>
  );
  return { node, nextIndex: end };
}

export function renderInline(text: string): React.ReactNode[] {
  const parts = text.split(/(!\[[^\]]*\]\((?:data:image\/[a-zA-Z0-9+.-]+;base64,[^\s)]+|https?:\/\/[^\s)]+)\)|\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^\s)]+\))/g);
  return parts.map((part, index) => {
    const image = markdownImage(part, index); if (image) return image;
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={index} className="font-semibold text-foreground">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return <InlineCodePill key={index} text={part.slice(1, -1)} />;
    }
    const link = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(part);
    if (link?.[1] && link[2]) return renderLink(link[1], link[2], index);
    return part;
  });
}

function renderLink(label: string, href: string, key: number): React.ReactNode {
  // Not a Duluin address: show the text and the address, but never as a clickable link.
  if (!isTrustedLink(href)) return <span key={key}>{label} ({href})</span>;
  return (
    <a key={key} href={href} target="_blank" rel="noopener noreferrer"
      className="font-medium text-brand-viper underline underline-offset-2 hover:opacity-80 [overflow-wrap:anywhere]">
      {label}
    </a>
  );
}

/**
 * Model answers can contain invented addresses. Only HTTPS links to Duluin domains are clickable;
 * anything else stays visible as text, so a made-up URL never becomes a one-click destination.
 */
export function isTrustedLink(href: string): boolean {
  try {
    const url = new URL(href);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" && TRUSTED_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

const TRUSTED_DOMAINS = ["duluin.com", "duluin.id"];
