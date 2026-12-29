"use client";

import * as React from "react";
import {
  AlertTriangle,
  BookmarkCheck,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  FileCode2,
  Info,
  Lightbulb,
  ShieldAlert,
  Terminal,
  XCircle,
} from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { ChartCard } from "@/components/charts/ChartCard";
import { parseChart, record } from "@/lib/charts/parse";
import { HtmlPreviewBlock, isHtmlCode } from "./MarkdownArtifacts";
import { MermaidBlock } from "./MermaidBlock";

export type CalloutKind = "note" | "tip" | "important" | "warning" | "caution";

const CALLOUT_STYLES: Record<CalloutKind, {
  readonly label: string;
  readonly box: string;
  readonly title: string;
  readonly icon: React.ReactNode;
}> = {
  note: {
    label: "Catatan",
    box: "border-sky-500/30 bg-sky-500/[0.06] dark:bg-sky-500/10",
    title: "text-sky-700 dark:text-sky-300",
    icon: <Info className="size-4 shrink-0 text-sky-600 dark:text-sky-400" />,
  },
  tip: {
    label: "Tips",
    box: "border-emerald-500/30 bg-emerald-500/[0.06] dark:bg-emerald-500/10",
    title: "text-emerald-700 dark:text-emerald-300",
    icon: <Lightbulb className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />,
  },
  important: {
    label: "Penting",
    box: "border-[var(--brand-viper)]/35 bg-[var(--brand-viper)]/[0.06] dark:bg-[var(--brand-viper)]/10",
    title: "text-[var(--brand-viper)]",
    icon: <BookmarkCheck className="size-4 shrink-0 text-[var(--brand-viper)]" />,
  },
  warning: {
    label: "Peringatan",
    box: "border-amber-500/35 bg-amber-500/[0.07] dark:bg-amber-500/10",
    title: "text-amber-700 dark:text-amber-300",
    icon: <AlertTriangle className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />,
  },
  caution: {
    label: "Perhatian",
    box: "border-destructive/35 bg-destructive/[0.06] dark:bg-destructive/10",
    title: "text-destructive",
    icon: <ShieldAlert className="size-4 shrink-0 text-destructive" />,
  },
};

export function CalloutBlock({ kind, children }: { readonly kind: CalloutKind; readonly children: React.ReactNode }) {
  const cfg = CALLOUT_STYLES[kind];
  return (
    <div className={cn("my-2 rounded-xl border border-l-4 px-3.5 py-2.5 text-[13.5px] leading-relaxed", cfg.box)}>
      <div className={cn("mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide", cfg.title)}>
        {cfg.icon}
        <span>{cfg.label}</span>
      </div>
      <div className="space-y-1.5 text-foreground/90">{children}</div>
    </div>
  );
}

const TOKEN_RE = /(\/\/[^\n]*|#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:const|let|var|function|return|import|export|from|type|interface|async|await|if|else|for|while|class|extends|new|try|catch|throw|true|false|null|undefined|def|elif|pass|with|as|in|not|and|or)\b|\b\d+(?:\.\d+)?\b)/g;

const HASH_COMMENT_LANG = /^(py|python|sh|bash|zsh|yaml|yml|toml)/;

function tokenClass(token: string, lang: string): string {
  if (token.startsWith("//") || (token.startsWith("#") && HASH_COMMENT_LANG.test(lang))) return "text-muted-foreground italic";
  if (token.startsWith('"') || token.startsWith("'") || token.startsWith("`")) return "text-emerald-700 dark:text-emerald-300";
  if (/^\d/.test(token)) return "text-sky-700 dark:text-sky-300";
  return "font-medium text-[var(--brand-viper)]";
}

function highlightCode(code: string, lang: string): React.ReactNode[] {
  if (!lang || lang === "text" || lang === "txt" || code.length > 16000) return [code];
  const nodes: React.ReactNode[] = [];
  let last = 0;
  let idx = 0;
  TOKEN_RE.lastIndex = 0;
  for (let match = TOKEN_RE.exec(code); match !== null; match = TOKEN_RE.exec(code)) {
    if (match.index > last) nodes.push(code.slice(last, match.index));
    const token = match[0];
    nodes.push(<span key={idx++} className={tokenClass(token, lang)}>{token}</span>);
    last = match.index + token.length;
  }
  if (last < code.length) nodes.push(code.slice(last));
  return nodes;
}

export function CodeBlock({ code, language }: { readonly code: string; readonly language: string }) {
  const [copied, setCopied] = React.useState(false);
  const { t, locale } = useI18n();
  const label = language || "text";
  const isShell = /^(bash|sh|zsh|powershell|ps1|cmd|shell)$/i.test(label);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard unavailable */ }
  };

  return (
    <div className="min-w-0 overflow-hidden rounded-xl border border-border bg-muted/50">
      <div className="flex items-center justify-between gap-2 border-b border-border/75 bg-muted px-3 py-1 text-xs text-muted-foreground">
        <span className="inline-flex min-w-0 items-center gap-1.5 truncate font-mono font-medium text-foreground/80">
          {isShell ? <Terminal className="size-3.5 text-[var(--brand-viper)]" /> : <FileCode2 className="size-3.5 text-[var(--brand-viper)]" />}
          <span className="truncate">{label}</span>
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          aria-label={copied ? t.message.copied : (locale === "id" ? "Salin kode" : "Copy code")}
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground transition hover:bg-background/80 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          {copied ? <Check className="size-3 text-emerald-600 dark:text-emerald-400" /> : <Copy className="size-3" />}
          <span>{copied ? t.message.copied : t.message.copy}</span>
        </button>
      </div>
      <pre tabIndex={0} className="max-w-full overflow-x-auto px-3.5 py-3 font-mono text-[13px] leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <code className="block w-full">{highlightCode(code, language)}</code>
      </pre>
    </div>
  );
}

const PASS_RE = /^(PASS|PASSED|LULUS|OK|HEALTHY|SUCCESS|SUCCEEDED)$/i;
const FAIL_RE = /^(FAIL|FAILED|GAGAL|ERROR|BLOCKED)$/i;
const WARN_RE = /^(WARN|WARNING|SKIPPED|PARTIAL|PENDING)$/i;
const FILE_PATH_RE = /^(?:[A-Za-z]:[\\/])?(?:[\w.-]+[\\/])+[\w.-]+\.[a-z0-9]{1,8}(?:#L\d+(?:-L?\d+)?)?$|^[\w.-]+\.(?:tsx?|jsx?|mjs|cjs|json|css|md|py|sql|yml|yaml|sh|ps1)$/i;

export function InlineCodePill({ text }: { readonly text: string }) {
  if (PASS_RE.test(text)) {
    return (
      <code className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[0.82em] font-semibold text-emerald-700 dark:text-emerald-300">
        <CheckCircle2 className="size-3 shrink-0" aria-hidden="true" />
        {text}
      </code>
    );
  }
  if (FAIL_RE.test(text)) {
    return (
      <code className="inline-flex items-center gap-1 rounded-md border border-destructive/30 bg-destructive/10 px-1.5 py-0.5 font-mono text-[0.82em] font-semibold text-destructive">
        <XCircle className="size-3 shrink-0" aria-hidden="true" />
        {text}
      </code>
    );
  }
  if (WARN_RE.test(text)) {
    return (
      <code className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[0.82em] font-semibold text-amber-700 dark:text-amber-300">
        <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
        {text}
      </code>
    );
  }
  if (FILE_PATH_RE.test(text)) {
    return (
      <code className="inline-flex max-w-full items-center gap-1 rounded-md bg-muted px-1.5 align-middle font-mono text-[0.86em] leading-6 text-foreground [overflow-wrap:anywhere]">
        <FileCode2 className="size-3 shrink-0 text-[var(--brand-viper)]" aria-hidden="true" />
        {text}
      </code>
    );
  }
  return (
    <code className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[0.86em]">
      {text}
    </code>
  );
}

export function CollapsibleDetails({ summary, children }: { readonly summary: string; readonly children: React.ReactNode }) {
  return (
    <details className="group my-2 rounded-xl border border-border bg-card/60 px-3.5 py-2 open:pb-3">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 text-sm font-medium text-foreground select-none">
        <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
        <span>{summary}</span>
      </summary>
      <div className="mt-2 space-y-2 border-t border-border/60 pt-2 text-sm text-foreground/90">{children}</div>
    </details>
  );
}

function tryParseInlineChart(rawCode: string) {
  try {
    const parsed = record(JSON.parse(rawCode));
    if (!parsed) return null;
    return parseChart(parsed.kind ? parsed : { ...parsed, kind: "viper_chart_v1" });
  } catch {
    return null;
  }
}

export function renderCodeFence(rawCode: string, lang: string, start: number): React.ReactNode {
  if (lang === "mermaid") return <MermaidBlock key={`mmd-${start}`} code={rawCode} />;
  if (lang === "chart" || lang === "viper-chart") {
    const spec = tryParseInlineChart(rawCode);
    if (spec) return <ChartCard key={`chart-${start}`} spec={spec} />;
  }
  if (isHtmlCode(rawCode, lang)) {
    return <HtmlPreviewBlock key={`html-${start}`} code={rawCode} language={lang || "html"} />;
  }
  return <CodeBlock key={`code-${start}`} code={rawCode} language={lang} />;
}
