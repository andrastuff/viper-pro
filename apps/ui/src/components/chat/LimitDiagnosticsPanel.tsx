"use client";

import { useId, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { limitCause, type LimitDiagnostics } from "@/lib/chat/limit-diagnostics";

function significant(value: number | null, format: Intl.NumberFormat) {
  return value === null ? undefined : format.format(value);
}

function Details({ data, en }: { readonly data: LimitDiagnostics; readonly en: boolean }) {
  const formatter = new Intl.NumberFormat(en ? "en-US" : "id-ID");
  const used = significant(data.usedTokens, formatter);
  const max = significant(data.maxTokens, formatter);
  const entries = [
    [en ? "Run token budget" : "Anggaran token run", used && max ? `${used} / ${max}` : undefined],
    [en ? "Context window" : "Jendela konteks", significant(data.contextWindow, formatter)],
    [en ? "Provider input" : "Input menurut provider", significant(data.inputTokens, formatter)],
    [en ? "Provider output" : "Output menurut provider", significant(data.outputTokens, formatter)],
    [en ? "Cached input" : "Input dari cache", significant(data.cachedInputTokens, formatter)],
  ];
  return (
    <>
      <p>{limitCause(data.cause, en)}</p>
      <dl className="mt-1.5 grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5">
        {entries.map(([label, value]) => value !== undefined && <div key={label} className="contents"><dt>{label}</dt><dd className="text-right tabular-nums">{value}</dd></div>)}
      </dl>
    </>
  );
}

export function LimitDiagnosticsPanel({ messageId, load }: {
  readonly messageId: string;
  readonly load: (messageId: string) => Promise<LimitDiagnostics | null>;
}) {
  const { locale } = useI18n();
  const en = locale === "en";
  const id = useId();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<LimitDiagnostics | null>();
  const [loading, setLoading] = useState(false);
  const toggle = () => {
    setOpen(!open);
    if (open || loading || result) return;
    setLoading(true);
    void load(messageId).then(setResult, () => setResult(null)).finally(() => setLoading(false));
  };
  return (
    <div className="px-3.5 text-xs text-muted-foreground">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={toggle} className="rounded py-1 underline underline-offset-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        {en ? "Pause details" : "Rincian jeda"}
      </button>
      {open && <div id={id} className="mb-1 rounded-lg border border-border bg-card p-2.5" aria-live="polite">
        {result ? <Details data={result} en={en} /> : loading ? (en ? "Loading details…" : "Memuat rincian…")
          : (en ? "Details are unavailable for this pause." : "Rincian untuk jeda ini tidak tersedia.")}
      </div>}
    </div>
  );
}
