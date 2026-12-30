"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { customAgentsApi as api, type AgentMemory, type CustomAgent } from "@/lib/agents/custom-api";
import type { CustomAgentLabels } from "@/lib/agents/custom-labels";
import { field } from "./CustomAgentForm";

/** Notes the agent may look up in every chat. Only the administrator and the bot's controller add or remove them. */
export function CustomAgentMemory({ agent, l }: { readonly agent: CustomAgent; readonly l: CustomAgentLabels }) {
  const [notes, setNotes] = useState<readonly AgentMemory[]>();
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(() => api.memories(agent.id).then(result => {
    if (result.ok) { setNotes(result.data.memories); setError(""); }
    else setError(result.message || l.failed);
  }), [agent.id, l.failed]);
  useEffect(() => { void load(); }, [load]);

  async function change(work: Promise<{ readonly ok: boolean; readonly message?: string }>) {
    const result = await work;
    if (result.ok) await load(); else setError(result.message || l.failed);
    return result.ok;
  }
  return (
    <section aria-label={l.memory} className="space-y-2 rounded-xl border border-border p-3 text-sm">
      <h4 className="font-medium">{l.memory}</h4>
      <p className="text-xs text-muted-foreground">{l.memoryHint}</p>
      {notes?.length === 0 && <p className="text-muted-foreground">{l.memoryEmpty}</p>}
      {notes && notes.length > 0 && <ul className="max-h-60 space-y-2 overflow-y-auto">
        {notes.map(note => <li key={note.noteId} className="flex items-start justify-between gap-2 rounded-lg border border-border p-2">
          <span className="min-w-0 whitespace-pre-wrap break-words">{note.text}</span>
          <Button type="button" size="sm" variant="ghost" aria-label={`${l.forget}: ${note.text}`} onClick={() => void change(api.forget(agent.id, note.noteId))}>{l.forget}</Button></li>)}
      </ul>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <form className="flex items-end gap-2" onSubmit={event => { event.preventDefault(); void change(api.remember(agent.id, text.trim())).then(ok => { if (ok) setText(""); }); }}>
        <label className="min-w-0 flex-1 space-y-1"><span>{l.newMemory}</span>
          <input className={field} required maxLength={1024} value={text} onChange={event => setText(event.target.value)} /></label>
        <Button type="submit" size="sm" disabled={!text.trim()}>{l.remember}</Button>
      </form>
    </section>
  );
}
