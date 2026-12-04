"use client";

import * as React from "react";
import { Check, Code2, Copy, Eye, Loader2 } from "lucide-react";
import { MarkdownRenderer } from "../../MarkdownRenderer";
import { cn } from "@/lib/utils";

type ViewMode = "rendered" | "raw";

function useMarkdownSource(url: string) {
  const [state, setState] = React.useState<{ readonly url: string; readonly text: string | null; readonly error: boolean }>({ url: "", text: null, error: false });
  React.useEffect(() => {
    let cancelled = false;
    fetch(url)
      .then((res) => (res.ok ? res.text() : Promise.reject(new Error("read failed"))))
      .then((text) => { if (!cancelled) setState({ url, text, error: false }); })
      .catch(() => { if (!cancelled) setState({ url, text: null, error: true }); });
    return () => { cancelled = true; };
  }, [url]);
  if (state.url !== url) return { loading: true, text: null, error: false };
  return { loading: false, text: state.text, error: state.error };
}

function CopyMarkdownButton({ text }: { readonly text: string }) {
  const [copied, setCopied] = React.useState(false);
  const handleCopy = () => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }).catch(() => undefined);
  };
  return (
    <button type="button" onClick={handleCopy} aria-label="Salin isi Markdown"
      className="flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground">
      {copied ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
      <span>{copied ? "Tersalin" : "Salin"}</span>
    </button>
  );
}

/** Lightbox preview body for `.md` files with Rendered Markdown vs Raw source toggle. */
export function MarkdownArtifactView({ blobUrl, name }: { readonly blobUrl: string; readonly name: string }) {
  const { loading, text, error } = useMarkdownSource(blobUrl);
  const [mode, setMode] = React.useState<ViewMode>("rendered");

  if (loading) {
    return (
      <div className="flex h-64 w-full max-w-3xl items-center justify-center rounded-xl border border-border bg-card text-muted-foreground">
        <Loader2 className="size-5 animate-spin" aria-label={`Memuat ${name}`} />
      </div>
    );
  }
  if (error || text === null) {
    return (
      <div role="alert" className="w-full max-w-md rounded-xl border border-border bg-muted/70 p-4 text-center text-xs text-foreground">
        Gagal memuat isi file Markdown. Gunakan tombol Unduh di atas untuk membuka file secara lokal.
      </div>
    );
  }

  return (
    <div className="flex size-full max-h-[82vh] max-w-4xl flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl">
      <div className="flex items-center justify-between gap-2 border-b border-border/70 bg-muted/40 px-3 py-2 text-xs">
        <div className="flex items-center gap-1 rounded-lg bg-background p-0.5 ring-1 ring-border/60">
          <button type="button" onClick={() => setMode("rendered")}
            className={cn("flex items-center gap-1 rounded-md px-2 py-1 font-medium transition",
              mode === "rendered" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground")}>
            <Eye className="size-3.5" />
            <span>Preview</span>
          </button>
          <button type="button" onClick={() => setMode("raw")}
            className={cn("flex items-center gap-1 rounded-md px-2 py-1 font-medium transition",
              mode === "raw" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground")}>
            <Code2 className="size-3.5" />
            <span>Raw</span>
          </button>
        </div>
        <CopyMarkdownButton text={text} />
      </div>
      <div className="flex-1 overflow-auto p-5 text-sm leading-7 text-foreground">
        {mode === "rendered" ? (
          <MarkdownRenderer content={text} />
        ) : (
          <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-foreground/90">{text}</pre>
        )}
      </div>
    </div>
  );
}
