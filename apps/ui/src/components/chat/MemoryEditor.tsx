"use client";
import type { ReactNode } from "react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { browserMemory, memoryError, validMemory } from "@/lib/memory/service";
import type { MemoryNote } from "@/lib/memory/types";

export function MemoryEditor({ initial = "", note, requestId, onSaved, onCancel, extra }: {
  readonly initial?: string; readonly note?: MemoryNote; readonly requestId?: string;
  readonly onSaved: () => void; readonly onCancel: () => void;
  /** Rendered on the same action row as Save/Cancel (e.g. the dismiss button). */
  readonly extra?: ReactNode;
}) {
  const { t } = useI18n();
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef<{ text: string; id: string } | null>(null);
  const attemptId = (value: string) => {
    if (attempt.current?.text !== value) attempt.current = { text: value, id: requestId && value === initial.trim() ? requestId : crypto.randomUUID() };
    return attempt.current.id;
  };
  const save = async () => {
    if (!validMemory(text) || busy) return;
    const value = text.trim();
    const service = browserMemory(); setBusy(true); setError("");
    try {
      const result = await service.api.save({ text: value, requestId: attemptId(value),
        ...(note ? { noteId: note.noteId, expectedRevision: note.revision } : {}) });
      if (!service.current()) return;
      if (result.status === "active") onSaved(); else setError(t.memory.conflict);
    } catch (reason) { if (service.current()) setError(memoryError(reason, t.memory)); }
    finally { setBusy(false); }
  };
  return <form onSubmit={event => { event.preventDefault(); void save(); }} className="space-y-2">
    <label className="block text-sm">{t.memory.text}
      <textarea value={text} onChange={event => setText(event.target.value)} disabled={busy} rows={3} maxLength={8192}
        className="mt-1 w-full resize-y rounded-lg border border-border bg-background p-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
    </label>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    <div className="flex flex-wrap items-center gap-2">
      <Button type="submit" size="sm" disabled={busy || !validMemory(text)}>{t.memory.save}</Button>
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onCancel}>{t.memory.cancel}</Button>
      {extra ? <div className="ms-auto">{extra}</div> : null}
    </div>
  </form>;
}