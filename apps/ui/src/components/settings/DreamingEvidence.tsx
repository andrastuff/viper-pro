"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { dreaming, type DreamEvidence, type DreamProposal } from "@/lib/memory/dreaming";
const label = (id: boolean, indonesia: string, english: string) => id ? indonesia : english;

export function DreamingEvidence({ workspace, proposal }: { workspace: string; proposal: DreamProposal }) {
  const { locale } = useI18n();
  const id = locale === "id";
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<DreamEvidence[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    void dreaming.evidence(workspace, proposal, abort.signal).then(result => {
      if (!abort.signal.aborted) { setItems(result.items); setError(false); }
    }).catch(() => { if (!abort.signal.aborted) { setItems(null); setError(true); } });
    return () => abort.abort();
  }, [open, workspace, proposal]);
  return <div className="text-xs text-muted-foreground">
    <button type="button" aria-expanded={open} className="hover:underline" onClick={() => setOpen(value => !value)}>
      {label(id, "Lihat bukti", "View evidence")}
    </button>
    {open && error ? <p role="alert">{label(id, "Bukti tidak tersedia atau izin telah dicabut.", "Evidence is unavailable or permission was revoked.")}</p> : null}
    {open && !items && !error ? <p role="status">{label(id, "Memuat bukti…", "Loading evidence…")}</p> : null}
    {open && items ? <ul className="mt-2 space-y-2">{items.map(item => <li key={item.id} className="rounded-lg bg-muted/40 p-2">
      <p className="whitespace-pre-wrap break-words text-foreground">{item.text}</p>
      <a href={`/chat/${encodeURIComponent(item.conversationId)}`} className="mt-1 inline-block underline">
        {label(id, "Buka percakapan", "Open conversation")}
      </a>
    </li>)}</ul> : null}
  </div>;
}
