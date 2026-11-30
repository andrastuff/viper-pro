"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmModal } from "@/components/ui/modal";
import { useI18n } from "@/lib/i18n";
import { useMemoryList } from "@/lib/memory/use-memory-list";
import { browserMemory, memoryError } from "@/lib/memory/service";
import type { MemoryNote } from "@/lib/memory/types";
import { MemoryEditor } from "./MemoryEditor";

export function MemoryPanel() {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const { page, error, reload } = useMemoryList(query, t.memory);
  const [editing, setEditing] = useState<MemoryNote | "new" | null>(null);
  const saved = () => { setEditing(null); reload(); };
  return <div className="space-y-3">
    <p className="text-sm text-muted-foreground">{t.memory.description}</p>
    <label className="block text-sm">{t.memory.search}
      <input value={query} onChange={event => setQuery(event.target.value)} maxLength={256} type="search"
        className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" />
    </label>
    <div className="flex gap-2">
      <Button size="sm" variant="outline" onClick={() => setEditing("new")}>{t.memory.add}</Button>
      <Button size="sm" variant="ghost" onClick={reload}>{t.memory.reload}</Button>
    </div>
    <ActiveEditor editing={editing} onSaved={saved} onCancel={() => setEditing(null)} />
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    {!page && !error ? <p role="status" className="text-sm">{t.memory.loading}</p> : null}
    <ul className="max-h-64 space-y-2 overflow-y-auto">
      {page?.items.map(note => <MemoryRow key={`${note.noteId}:${note.revision}`} note={note} onEdit={() => setEditing(note)} onDeleted={saved} />)}
    </ul>
    {page?.items.length === 0 ? <p className="text-sm text-muted-foreground">{t.memory.empty}</p> : null}
    {page?.hasMore ? <p className="text-xs text-muted-foreground">{t.memory.more}</p> : null}
    <p className="text-xs text-muted-foreground">{t.memory.retention}</p>
  </div>;
}
function ActiveEditor({ editing, onSaved, onCancel }: {
  readonly editing: MemoryNote | "new" | null; readonly onSaved: () => void; readonly onCancel: () => void;
}) {
  if (!editing) return null;
  const note = editing === "new" ? undefined : editing;
  return <MemoryEditor key={note ? `${note.noteId}:${note.revision}` : "new"} initial={note?.text}
    note={note} onSaved={onSaved} onCancel={onCancel} />;
}
function MemoryRow({ note, onEdit, onDeleted }: {
  readonly note: MemoryNote; readonly onEdit: () => void; readonly onDeleted: () => void;
}) {
  const { t } = useI18n();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requestId = useState(() => crypto.randomUUID())[0];
  const remove = async () => {
    const service = browserMemory(); setBusy(true); setError("");
    try { await service.api.delete(note, requestId); if (service.current()) onDeleted(); }
    catch (reason) { if (service.current()) setError(memoryError(reason, t.memory)); }
    finally { setBusy(false); }
  };
  return <li className="rounded-xl border border-border/70 bg-background/80 p-3.5 transition-colors hover:border-border">
    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{note.text}</p>
    <div className="mt-2 flex gap-1.5">
      <Button size="sm" variant="ghost" disabled={busy} onClick={onEdit}>{t.memory.edit}</Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(true)}>{t.memory.remove}</Button>
    </div>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    <ConfirmModal open={confirming} onClose={() => setConfirming(false)} onConfirm={() => void remove()}
      title={t.memory.deleteTitle} description={t.memory.deleteDesc} confirmLabel={t.memory.remove} cancelLabel={t.memory.cancel} />
  </li>;
}
