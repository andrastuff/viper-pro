import * as React from "react";
import { Check, Copy } from "lucide-react";
import { HtmlPreviewBlock, isHtmlCode, markdownImage } from "./MarkdownArtifacts";

interface MarkdownRendererProps {
  readonly content: string;
}

export function MarkdownRenderer({ content }: MarkdownRendererProps) {
  const blocks = React.useMemo(() => parseBlocks(content), [content]);
  return <div className="space-y-3 break-words">{blocks}</div>; // size/leading inherit from the message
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

/** One block starting at `i`: rule, code, table, heading, lists or a paragraph. */
function parseBlock(lines: string[], i: number): Parsed {
  const line = lines[i] ?? "";
  const trimmed = line.trim();
  if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) return { node: <hr key={`hr-${i}`} className="my-4 border-border" />, nextIndex: i + 1 };
  if (line.startsWith("```")) return parseCodeBlock(lines, i);
  const image = markdownImage(trimmed, `img-${i}`);
  if (image) return { node: image, nextIndex: i + 1 };
  if (trimmed.startsWith("|") && trimmed.endsWith("|")) return parseTable(lines, i);
  if (/^#{1,3}\s/.test(line)) return { node: parseHeading(line, i), nextIndex: i + 1 };
  if (/^\d+\.\s/.test(trimmed)) return parseOrderedList(lines, i);
  if (/^[-*]\s/.test(trimmed)) return parseUnorderedList(lines, i);
  return { node: <p key={`p-${i}`}>{renderInline(line)}</p>, nextIndex: i + 1 };
}

function parseHeading(line: string, index: number): React.ReactNode {
  if (line.startsWith("### ")) {
    return <h3 key={`h3-${index}`} className="pt-1 font-semibold text-foreground">{renderInline(line.slice(4))}</h3>;
  }
  if (line.startsWith("## ")) {
    return <h2 key={`h2-${index}`} className="pt-2 text-[1.05em] font-semibold text-foreground">{renderInline(line.slice(3))}</h2>;
  }
  return <h1 key={`h1-${index}`} className="pt-2 text-[1.15em] font-semibold text-foreground">{renderInline(line.slice(2))}</h1>;
}

function parseCodeBlock(lines: string[], start: number): { node: React.ReactNode; nextIndex: number } {
  let end = start + 1;
  const firstLine = lines[start] ?? "";
  const lang = firstLine.slice(3).trim().toLowerCase();
  const codeLines: string[] = [];
  while (end < lines.length && !lines[end]?.startsWith("```")) {
    codeLines.push(lines[end] ?? "");
    end++;
  }
  const nextIndex = end < lines.length ? end + 1 : end;
  const rawCode = codeLines.join("\n");

  const isHtml = isHtmlCode(rawCode, lang);
  if (isHtml) {
    return {
      node: <HtmlPreviewBlock key={`html-${start}`} code={rawCode} language={lang || "html"} />,
      nextIndex,
    };
  }

  return { node: <CodeBlock key={`code-${start}`} code={rawCode} />, nextIndex };
}

function CodeBlock({ code }: { readonly code: string }) {
  const [copied, setCopied] = React.useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="group relative">
      <button
        type="button"
        onClick={() => void copy()}
        aria-label={copied ? "Copied" : "Copy code"}
        title={copied ? "Copied" : "Copy"}
        className="absolute right-2 top-2 z-10 rounded-md border border-border bg-background/80 p-1.5 text-muted-foreground opacity-70 transition hover:text-foreground hover:opacity-100 focus-visible:opacity-100 group-hover:opacity-100"
      >
        {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      </button>
      <pre className="max-w-full overflow-x-auto rounded-lg border border-border bg-muted/60 p-3 pr-11 font-mono text-[13px]">
        <code className="block w-full">{code}</code>
      </pre>
    </div>
  );
}

function parseTable(lines: string[], start: number): { node: React.ReactNode; nextIndex: number } {
  const tableLines: string[] = [];
  let end = start;
  while (end < lines.length && lines[end]?.trim().startsWith("|") && lines[end]?.trim().endsWith("|")) {
    tableLines.push(lines[end]?.trim() ?? "");
    end++;
  }
  const header = tableLines[0] ? splitTableRow(tableLines[0]) : [];
  const bodyRows = tableLines.slice(2).map(splitTableRow);

  const node = (
    <div key={`table-${start}`} className="max-w-full overflow-x-auto rounded-lg border border-border">
      <table className="w-full min-w-full border-collapse text-left text-sm">
        <thead className="bg-muted/70 font-semibold border-b border-border/80 text-foreground">
          <tr>
            {header.map((col, idx) => (
              <th key={idx} className="p-2 sm:p-2.5 border-r border-border/60 last:border-r-0 whitespace-nowrap">
                {renderInline(col)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">
          {bodyRows.map((row, rIdx) => (
            <tr key={rIdx} className="hover:bg-muted/30 transition-colors">
              {row.map((cell, cIdx) => (
                <td key={cIdx} className="p-2 sm:p-2.5 border-r border-border/60 last:border-r-0">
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
    <ol key={`ol-${start}`} start={first} className="list-decimal space-y-2 pl-5">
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
    <ul key={`ul-${start}`} className="list-disc space-y-1 pl-5">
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
      return (
        <code key={index} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.85em] border border-border/60">
          {part.slice(1, -1)}
        </code>
      );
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
      className="text-primary underline underline-offset-2 hover:opacity-80 font-medium break-words">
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
