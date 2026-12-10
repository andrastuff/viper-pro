"use client";

import * as React from "react";
import { Check, Copy, Loader2 } from "lucide-react";

export function TextArtifactView({ blobUrl, name }: { readonly blobUrl: string; readonly name: string }) {
  const [state, setState] = React.useState<{ readonly url: string; readonly text: string | null; readonly error: boolean }>({ url: "", text: null, error: false });
  const [copied, setCopied] = React.useState(false);

  React.useEffect(() => {
    const controller = new AbortController();
    fetch(blobUrl, { signal: controller.signal })
      .then(response => response.ok ? response.text() : Promise.reject(new Error("read failed")))
      .then(text => setState({ url: blobUrl, text, error: false }))
      .catch(() => { if (!controller.signal.aborted) setState({ url: blobUrl, text: null, error: true }); });
    return () => controller.abort();
  }, [blobUrl]);

  if (state.url !== blobUrl) return <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={`Memuat ${name}`} />;
  if (state.error || state.text === null) return <p role="alert" className="rounded-xl border border-border bg-card p-4 text-sm">Gagal memuat file. Gunakan tombol Unduh untuk membuka file.</p>;

  const text = state.text;
  const copy = () => {
    void navigator.clipboard?.writeText(text).then(() => setCopied(true)).catch(() => undefined);
  };
  return (
    <div className="flex h-full max-h-[82vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl">
      <div className="flex justify-end border-b border-border/70 bg-muted/40 px-3 py-2">
        <button type="button" onClick={copy} aria-label="Salin isi file"
          className="flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground">
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          {copied ? "Tersalin" : "Salin"}
        </button>
      </div>
      <pre className="flex-1 overflow-auto whitespace-pre-wrap break-words p-5 font-mono text-xs leading-relaxed text-foreground">{text}</pre>
    </div>
  );
}
