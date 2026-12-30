"use client";

import { useEffect, useRef, useState } from "react";
import { Inbox as InboxIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { startVisiblePoll } from "@/lib/page-visibility";
import { newTaskRequestId, permanentAgentsApi as api, type AgentTask, type PersistentAgent } from "@/lib/agents/api";
import { partialLabel } from "@/lib/chat/partial-label";
import { SettingsCard } from "./settings-ui";
import { AgentSchedulesPanel } from "./AgentSchedulesPanel";

const input = "w-full rounded-md border bg-background px-2 py-1 text-sm";
const terminal = new Set(["completed", "failed", "partial", "cancelled"]);
const labels = {
  id: { title: "Agen permanen", create: "Buat agen", name: "Nama agen", role: "Instruksi agen", select: "Pilih agen", edit: "Ubah agen",
    save: "Simpan", close: "Tutup", prompt: "Tugas", time: "Jadwalkan (opsional)", send: "Kirim tugas", tasks: "Kotak masuk",
    view: "Lihat hasil", cancel: "Batalkan", handoff: "Teruskan hasil", forwarding: "Hasil akan diteruskan ke agen yang dipilih.",
    error: "Operasi gagal.", empty: "Belum ada tugas.", noResult: "Belum ada hasil teks." },
  en: { title: "Persistent agents", create: "Create agent", name: "Agent name", role: "Agent instructions", select: "Select an agent", edit: "Edit agent",
    save: "Save", close: "Close", prompt: "Task", time: "Schedule (optional)", send: "Send task", tasks: "Inbox",
    view: "View result", cancel: "Cancel", handoff: "Forward result", forwarding: "The result will be forwarded to the selected agent.",
    error: "Operation failed.", empty: "No tasks yet.", noResult: "No text result yet." },
};
const states: Record<string, string> = { scheduled: "Terjadwal", queued: "Dalam antrean", running: "Berjalan", completed: "Selesai",
  failed: "Gagal", partial: "Sebagian", cancelled: "Dibatalkan", waiting_for_input: "Menunggu input" };
type Labels = typeof labels.en;

function taskStatus(task: AgentTask, locale: string): string {
  if (task.status === "partial" && task.partialKind) return partialLabel(task.partialKind, locale);
  return locale === "id" ? states[task.status] ?? task.status : task.status.replaceAll("_", " ");
}

export function PersistentAgents({ initialAgentId }: { readonly initialAgentId?: string }) {
  const { locale } = useI18n();
  const l = labels[locale === "id" ? "id" : "en"];
  const [agents, setAgents] = useState<PersistentAgent[]>([]);
  const [selected, setSelected] = useState("");
  const [editing, setEditing] = useState<PersistentAgent | "new" | null>(null);
  const [source, setSource] = useState<string>();
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void api.list().then(result => {
      if (!live) return;
      if (result.ok) {
        const { agents } = result.data;
        setAgents(agents);
        setSelected(agents.find(agent => agent.id === initialAgentId)?.id ?? agents[0]?.id ?? "");
      }
      else setError(result.message || l.error);
    });
    return () => { live = false; };
  }, [initialAgentId, l.error]);
  const current = agents.find(agent => agent.id === selected);
  const saved = (agent: PersistentAgent) => {
    setAgents(previous => [agent, ...previous.filter(item => item.id !== agent.id)]);
    setSelected(agent.id); setEditing(null);
  };
  return (
    <SettingsCard id="persistent-agents" title={l.title} icon={<InboxIcon />}>
      <div className="space-y-3">
        <div className="flex justify-end">
          <Button type="button" size="sm" variant="outline" onClick={() => setEditing("new")}>{l.create}</Button>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {editing && <AgentEditor key={editing === "new" ? editing : editing.id} agent={editing === "new" ? undefined : editing}
          l={l} saved={saved} close={() => setEditing(null)} />}
        {agents.length > 0 && (
          <div className="flex items-end gap-2">
            <label className="flex-1 text-sm">{l.select}
              <select className={input} value={selected} onChange={event => setSelected(event.target.value)}>
                {agents.map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
              </select>
            </label>
            {current && <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(current)}>{l.edit}</Button>}
          </div>
        )}
        {current && <Inbox key={current.id} agent={current} l={l} locale={locale} source={source} setSource={setSource} />}
        {current && <AgentSchedulesPanel agentId={current.id} locale={locale} />}
      </div>
    </SettingsCard>
  );
}

function AgentEditor({ agent, l, saved, close }: {
  agent: PersistentAgent | undefined; l: Labels; saved: (agent: PersistentAgent) => void; close: () => void;
}) {
  const [name, setName] = useState(agent?.name ?? "");
  const [instructions, setInstructions] = useState(agent?.instructions ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    setBusy(true);
    const result = await api.save({ name, instructions }, agent);
    setBusy(false);
    if (result.ok) saved(result.data); else setError(result.message || l.error);
  }
  return <form className="space-y-2" onSubmit={event => { event.preventDefault(); void save(); }}>
    <label className="block text-sm">{l.name}<input className={input} required minLength={2} maxLength={80} value={name} onChange={event => setName(event.target.value)} /></label>
    <label className="block text-sm">{l.role}<textarea className={input} required minLength={10} maxLength={2000}
      value={instructions} onChange={event => setInstructions(event.target.value)} /></label>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <Button type="submit" size="sm" disabled={busy}>{l.save}</Button>{" "}
    <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={close}>{l.close}</Button>
  </form>;
}

function Inbox({ agent, l, locale, source, setSource }: {
  agent: PersistentAgent; l: Labels; locale: string; source: string | undefined; setSource: (value: string | undefined) => void;
}) {
  const [tasks, setTasks] = useState<AgentTask[]>([]);
  const [error, setError] = useState("");
  const [answer, setAnswer] = useState<string>();
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    let previous = "";
    async function refresh(): Promise<boolean> {
      const result = await api.tasks(agent.id);
      if (!live) return true;
      if (!result.ok) { setError(result.message || l.error); return false; }
      const signature = JSON.stringify(result.data.tasks);
      const changed = signature !== previous; // unchanged list: no re-render, and the poll backs off
      previous = signature;
      if (changed) setTasks(result.data.tasks);
      return changed;
    }
    void refresh();
    // Hidden tab: no polling; unchanged list: 2.5 s backs off to 10 s.
    const stop = startVisiblePoll(refresh, 2500, 10_000);
    return () => { live = false; stop(); };
  }, [agent.id, l.error, version]);
  async function show(task: string) {
    const result = await api.result(task);
    if (result.ok) setAnswer(result.data.answer || l.noResult); else setError(result.message || l.error);
  }
  async function cancel(task: string) {
    const result = await api.cancel(task);
    if (result.ok) setVersion(value => value + 1); else setError(result.message || l.error);
  }
  return <div className="space-y-3">
    <TaskForm agentId={agent.id} l={l} source={source} onClear={() => setSource(undefined)}
      onSent={() => { setSource(undefined); setVersion(value => value + 1); }} />
    <h4 className="text-sm font-medium">{l.tasks}</h4>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {tasks.length === 0 && <p className="text-xs text-muted-foreground">{l.empty}</p>}
    <ul className="max-h-56 divide-y divide-border overflow-y-auto rounded-md border">
      {tasks.map(task => <li key={task.id} className="flex flex-wrap items-center justify-between gap-2 p-2 text-xs">
        <span className="min-w-0 break-words"><strong>{task.title}</strong><br />
          {taskStatus(task, locale)} · {new Date(task.dueAt).toLocaleString(locale)}</span>
        <div className="space-x-1"><Button type="button" variant="ghost" size="sm" onClick={() => void show(task.id)}>{l.view}</Button>
          {(task.status === "completed" || task.status === "partial" || !terminal.has(task.status)) && <Button type="button" variant="ghost" size="sm" onClick={() => setSource(task.id)}>{l.handoff}</Button>}
          {!terminal.has(task.status) && <Button type="button" variant="ghost" size="sm" onClick={() => void cancel(task.id)}>{l.cancel}</Button>}</div>
      </li>)}
    </ul>
    {answer && <div className="space-y-2"><p className="whitespace-pre-wrap break-words rounded-md border p-2 text-sm">{answer}</p>
      <Button type="button" size="sm" variant="ghost" onClick={() => setAnswer(undefined)}>{l.close}</Button></div>}
  </div>;
}

function TaskForm({ agentId, l, source, onClear, onSent }: {
  agentId: string; l: Labels; source: string | undefined; onClear: () => void; onSent: () => void;
}) {
  const [prompt, setPrompt] = useState("");
  const [time, setTime] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<{ payload: string; id: string } | undefined>(undefined);
  async function send() {
    const payload = JSON.stringify([prompt, time, source]);
    if (request.current?.payload !== payload) request.current = { payload, id: newTaskRequestId() };
    setBusy(true);
    const result = await api.send(agentId, { prompt, requestId: request.current.id,
      ...(time ? { dueAt: new Date(time).toISOString() } : {}), ...(source ? { sourceId: source } : {}) });
    setBusy(false);
    if (!result.ok) { setError(result.message || l.error); return; }
    request.current = undefined; setError(""); setPrompt(""); setTime(""); onSent();
  }
  return <form className="space-y-2" onSubmit={event => { event.preventDefault(); void send(); }}>
    {source && <p className="text-sm">{l.forwarding} <Button type="button" size="sm" variant="ghost" onClick={onClear}>{l.close}</Button></p>}
    <label className="block text-sm">{l.prompt}<textarea className={input} required maxLength={6000} value={prompt}
      onChange={event => setPrompt(event.target.value)} /></label>
    <label className="block text-sm">{l.time}<input type="datetime-local" className={input} value={time} onChange={event => setTime(event.target.value)} /></label>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <Button type="submit" size="sm" disabled={busy || !prompt.trim()}>{l.send}</Button>
  </form>;
}
