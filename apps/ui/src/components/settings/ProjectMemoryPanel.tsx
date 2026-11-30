"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmModal } from "@/components/ui/modal";
import { useI18n } from "@/lib/i18n";
import { projectMemory, type ProjectMemoryHit, type ProjectMemoryNote } from "@/lib/memory/project";

export function ProjectMemoryPanel({ defaultOpen = false }: { readonly defaultOpen?: boolean } = {}) {
  const { locale } = useI18n();
  const [open, setOpen] = useState(defaultOpen);
  if (defaultOpen) return <ProjectNotes />;
  return <section className="mt-5 border-t border-border pt-4">
    <Button size="sm" variant="outline" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      {locale === "id" ? "Memori proyek" : "Project memory"}
    </Button>
    {open ? <ProjectNotes /> : null}
  </section>;
}

function ProjectNotes() {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<ProjectMemoryHit[] | null>(null);
  const [note, setNote] = useState<ProjectMemoryNote | null>(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [loadingNote, setLoadingNote] = useState(false);
  useEffect(() => {
    const control = new AbortController();
    void projectMemory.list(query, control.signal).then(result => {
      if (!control.signal.aborted) { setItems(result.items); setError(""); }
    }).catch(reason => {
      if (!control.signal.aborted) setError(reason instanceof Error && reason.message === "HTTP_404" ? t.memory.unavailable : t.memory.error);
    });
    return () => control.abort();
  }, [query, refresh, t.memory.error, t.memory.unavailable]);
  const read = async (id: string) => {
    setLoadingNote(true);
    try { setNote(await projectMemory.read(id)); setError(""); }
    catch { setError(t.memory.error); }
    finally { setLoadingNote(false); }
  };
  const updated = () => { setNote(null); setRefresh(value => value + 1); };
  return <div className="mt-3 space-y-3">
    <label className="block text-sm">{t.memory.search}
      <input type="search" maxLength={200} value={query} onChange={event => setQuery(event.target.value)}
        className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" />
    </label>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    {!items && !error ? <p role="status" className="text-sm">{t.memory.loading}</p> : null}
    {items?.length === 0 ? <p className="text-sm text-muted-foreground">{t.memory.empty}</p> : null}
    <ul className="max-h-72 space-y-2 overflow-y-auto pr-1">
      {items?.map(item => <li key={item.id} className="rounded-xl border border-border/70 bg-background/80 px-3.5 py-2.5 text-sm transition-colors hover:border-border">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button type="button" className="text-left font-medium text-foreground hover:underline" disabled={loadingNote} onClick={() => void read(item.id)}>{item.title}</button>
          <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{item.project} · {item.kind}</span>
        </div>
        <p className="mt-1 break-words text-xs leading-relaxed text-muted-foreground">{item.snippet}</p>
      </li>)}
    </ul>
    {note ? <NoteEditor key={`${note.id}:${note.revision}`} note={note} onClose={() => setNote(null)} onChanged={updated} /> : null}
  </div>;
}

function NoteEditor({ note, onClose, onChanged }: {
  note: ProjectMemoryNote; onClose: () => void; onChanged: () => void;
}) {
  const { t, locale } = useI18n();
  const [body, setBody] = useState(note.body);
  const [date, setDate] = useState(note.expiresAt?.slice(0, 10) ?? "");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true); setError("");
    try { await work(); onChanged(); }
    catch (reason) {
      const code = reason instanceof Error ? reason.message : "";
      setError(code === "HTTP_409" ? t.memory.conflict : code === "HTTP_400" ? t.memory.invalid : t.memory.error);
    } finally { setBusy(false); }
  };
  const expiry = () => date === note.expiresAt?.slice(0, 10) ? note.expiresAt : date ? `${date}T23:59:59.999Z` : null;
  return <form className="space-y-2 rounded-lg border border-border p-3" onSubmit={event => {
    event.preventDefault(); void run(() => projectMemory.edit(note, body.trim(), expiry()));
  }}>
    <p className="break-words text-sm font-medium">{note.title}</p>
    <label className="block text-sm">{locale === "id" ? "Isi catatan" : "Note"}
      <textarea className="mt-1 w-full rounded-lg border border-border bg-background p-2" value={body} maxLength={2000}
        onChange={event => setBody(event.target.value)} required rows={4} />
    </label>
    <label className="block text-sm">{locale === "id" ? "Kedaluwarsa (UTC)" : "Expires (UTC)"}
      <input type="date" className="ml-2 rounded border border-border bg-background px-2 py-1" value={date} onChange={event => setDate(event.target.value)} />
    </label>
    <p className="break-all text-xs text-muted-foreground">{locale === "id" ? "Terakhir diedit oleh" : "Last edited by"} {note.updatedBy} · v{note.revision}</p>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    <div className="flex flex-wrap gap-1">
      <Button type="submit" size="sm" disabled={busy || !body.trim()}>{t.memory.save}</Button>
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onClose}>{t.memory.cancel}</Button>
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm(true)}>{t.memory.remove}</Button>
    </div>
    <ConfirmModal open={confirm} onClose={() => setConfirm(false)} onConfirm={() => { setConfirm(false); void run(() => projectMemory.remove(note)); }}
      title={t.memory.deleteTitle} description={t.memory.deleteDesc} confirmLabel={t.memory.remove} cancelLabel={t.memory.cancel} />
  </form>;
}
