"use client";

import * as React from "react";
import { Check, Code2, Copy, Download, Eye, GitFork } from "lucide-react";
import { CodeBlock } from "./MarkdownBlocks";

function isDarkTheme(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.classList.contains("dark");
}

function downloadSvg(svg: string) {
  const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "viper-diagram.svg";
  link.click();
  URL.revokeObjectURL(url);
}

function useMermaidSvg(code: string): string | null {
  const id = React.useId().replace(/:/g, "-");
  const [svg, setSvg] = React.useState<string | null>(null);

  React.useEffect(() => {
    let active = true;
    const renderDiagram = async () => {
      try {
        const mod = await import("mermaid");
        const mermaid = mod.default;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: isDarkTheme() ? "dark" : "default",
        });
        const out = await mermaid.render(`viper-mmd-${id}`, code);
        if (active) setSvg(out.svg);
      } catch {
        if (active) setSvg(null);
      }
    };
    void renderDiagram();
    return () => { active = false; };
  }, [code, id]);

  return svg;
}

function MermaidHeader({ code, svg, onShowCode }: {
  readonly code: string; readonly svg: string; readonly onShowCode: () => void;
}) {
  const [copied, setCopied] = React.useState(false);
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard unavailable */ }
  };

  return (
    <div className="flex items-center justify-between border-b border-border/80 bg-muted/60 px-3 py-1.5 text-[11px] text-muted-foreground">
      <span className="inline-flex items-center gap-1.5 font-mono font-medium uppercase tracking-wider text-foreground/75">
        <GitFork className="size-3.5 text-[var(--brand-viper)]" />
        mermaid
      </span>
      <div className="flex items-center gap-1">
        <button type="button" onClick={onShowCode} aria-label="Lihat kode mermaid"
          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-muted-foreground transition hover:bg-background/80 hover:text-foreground">
          <Code2 className="size-3" /><span>Kode</span>
        </button>
        <button type="button" onClick={() => void handleCopy()} aria-label={copied ? "Tersalin" : "Salin kode"}
          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-muted-foreground transition hover:bg-background/80 hover:text-foreground">
          {copied ? <Check className="size-3 text-emerald-600 dark:text-emerald-400" /> : <Copy className="size-3" />}
          <span>{copied ? "Tersalin" : "Salin"}</span>
        </button>
        <button type="button" onClick={() => downloadSvg(svg)} aria-label="Unduh SVG"
          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-muted-foreground transition hover:bg-background/80 hover:text-foreground">
          <Download className="size-3" /><span>SVG</span>
        </button>
      </div>
    </div>
  );
}

export function MermaidBlock({ code }: { readonly code: string }) {
  const svg = useMermaidSvg(code);
  const [showCode, setShowCode] = React.useState(false);

  if (!svg || showCode) {
    return (
      <div>
        {svg ? (
          <div className="mb-1 flex justify-end">
            <button type="button" onClick={() => setShowCode(false)}
              className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-accent">
              <Eye className="size-3" /><span>Lihat Diagram</span>
            </button>
          </div>
        ) : null}
        <CodeBlock code={code} language="mermaid" />
      </div>
    );
  }

  return (
    <div className="my-2.5 overflow-hidden rounded-xl border border-border bg-card shadow-xs">
      <MermaidHeader code={code} svg={svg} onShowCode={() => setShowCode(true)} />
      <div
        className="flex justify-center overflow-x-auto bg-background/50 p-4 [&_svg]:max-w-full [&_svg]:h-auto"
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    </div>
  );
}
