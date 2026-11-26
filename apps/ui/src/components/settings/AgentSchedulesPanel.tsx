"use client";

import * as React from "react";
import { Clock, Pause, Play, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  permanentAgentsApi as api,
  type AgentSchedule,
  type NotifyChannel,
} from "@/lib/agents/api";

const INTERVALS = [
  { label: "15 Menit", value: 15 },
  { label: "1 Jam", value: 60 },
  { label: "6 Jam", value: 360 },
  { label: "Harian (24 Jam)", value: 1440 },
] as const;

const CHANNELS: { label: string; value: NotifyChannel }[] = [
  { label: "Inbox Saja", value: "none" },
  { label: "Kirim ke Telegram", value: "telegram" },
  { label: "Kirim ke Email SMTP", value: "email" },
  { label: "Telegram + Email", value: "both" },
];

const inputCls = "w-full rounded-md border bg-background px-2 py-1 text-xs";

function channelLabel(ch: NotifyChannel): string {
  return CHANNELS.find((c) => c.value === ch)?.label ?? ch;
}

/** Ambient Autonomy UI: recurring periodic schedules + Telegram / Email notification routing. */
export function AgentSchedulesPanel({ agentId, locale }: { readonly agentId: string; readonly locale: string }) {
  const [items, setItems] = React.useState<AgentSchedule[]>([]);
  const [adding, setAdding] = React.useState(false);
  const [error, setError] = React.useState("");

  const reload = React.useCallback(async () => {
    const res = await api.listSchedules(agentId);
    if (res.ok) {
      setItems(Array.isArray(res.data?.schedules) ? res.data.schedules : []);
      setError("");
    }
  }, [agentId]);

  React.useEffect(() => {
    let live = true;
    void api.listSchedules(agentId).then((res) => {
      if (live && res.ok) setItems(Array.isArray(res.data?.schedules) ? res.data.schedules : []);
    });
    return () => { live = false; };
  }, [agentId]);

  const toggle = async (s: AgentSchedule) => {
    const res = await api.toggleSchedule(s.id, !s.enabled);
    if (res.ok) setItems((prev) => prev.map((x) => (x.id === s.id ? res.data : x)));
    else setError(res.message || "Gagal mengubah jadwal.");
  };

  const remove = async (id: string) => {
    const res = await api.deleteSchedule(id);
    if (res.ok) setItems((prev) => prev.filter((x) => x.id !== id));
    else setError(res.message || "Gagal menghapus jadwal.");
  };

  return (
    <div className="mt-4 space-y-2 border-t border-border pt-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <Clock className="size-3.5 text-[var(--brand-viper)]" />
          <span>Jadwal Berkala (Otomatis)</span>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => setAdding((v) => !v)} className="h-7 gap-1 text-xs">
          <Plus className="size-3" /> {adding ? "Tutup" : "Tambah Jadwal"}
        </Button>
      </div>
      {adding ? <ScheduleCreateForm agentId={agentId} onSaved={() => { setAdding(false); void reload(); }} /> : null}
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground">Belum ada jadwal berkala. Tambahkan jadwal untuk pemantauan atau laporan otomatis.</p>
      ) : (
        <ul className="divide-y divide-border rounded-md border">
          {items.map((s) => (
            <ScheduleRow key={s.id} schedule={s} locale={locale} onToggle={() => void toggle(s)} onDelete={() => void remove(s.id)} />
          ))}
        </ul>
      )}
    </div>
  );
}

function ScheduleRow({ schedule, locale, onToggle, onDelete }: {
  readonly schedule: AgentSchedule; readonly locale: string; readonly onToggle: () => void; readonly onDelete: () => void;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 p-2 text-xs">
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-foreground">{schedule.name} {schedule.enabled ? "" : "(Dijeda)"}</p>
        <p className="truncate text-muted-foreground">
          Setiap {schedule.intervalMinutes} menit · {channelLabel(schedule.notifyChannel)} · Berikutnya: {new Date(schedule.nextRunAt).toLocaleString(locale)}
        </p>
      </div>
      <div className="flex items-center gap-1">
        <Button type="button" size="icon" variant="ghost" onClick={onToggle} title={schedule.enabled ? "Jeda" : "Aktifkan"} aria-label={schedule.enabled ? "Jeda jadwal" : "Aktifkan jadwal"} className="size-7">
          {schedule.enabled ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
        </Button>
        <Button type="button" size="icon" variant="ghost" onClick={onDelete} title="Hapus jadwal" aria-label={`Hapus jadwal ${schedule.name}`} className="size-7 text-muted-foreground hover:text-destructive">
          <Trash2 className="size-3.5" />
        </Button>
      </div>
    </li>
  );
}

function ScheduleCreateForm({ agentId, onSaved }: { readonly agentId: string; readonly onSaved: () => void }) {
  const [name, setName] = React.useState("");
  const [prompt, setPrompt] = React.useState("");
  const [intervalMinutes, setIntervalMinutes] = React.useState(60);
  const [notifyChannel, setNotifyChannel] = React.useState<NotifyChannel>("none");
  const [notifyTarget, setNotifyTarget] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError("");
    const res = await api.createSchedule(agentId, {
      name, prompt, intervalMinutes, notifyChannel,
      ...(notifyTarget.trim() ? { notifyTarget: notifyTarget.trim() } : {}),
    });
    setBusy(false);
    if (res.ok) onSaved();
    else setError(res.message || "Gagal menyimpan jadwal.");
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-2 rounded-lg border border-border/80 bg-muted/20 p-2.5 text-xs">
      <input placeholder="Nama jadwal (mis. Ringkasan Repo Harian)" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} className={inputCls} />
      <textarea rows={2} placeholder="Instruksi yang dijalankan agen setiap interval..." value={prompt} onChange={(e) => setPrompt(e.target.value)} required className={inputCls} />
      <div className="grid grid-cols-2 gap-2">
        <select aria-label="Interval jadwal" value={intervalMinutes} onChange={(e) => setIntervalMinutes(Number(e.target.value))} className={inputCls}>
          {INTERVALS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <select aria-label="Saluran notifikasi" value={notifyChannel} onChange={(e) => setNotifyChannel(e.target.value as NotifyChannel)} className={inputCls}>
          {CHANNELS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
      </div>
      {(notifyChannel === "email" || notifyChannel === "both") ? (
        <input placeholder="Email tujuan opsional (kosong = penerima default SMTP)" value={notifyTarget} onChange={(e) => setNotifyTarget(e.target.value)} className={inputCls} />
      ) : null}
      {error ? <p role="alert" className="text-destructive">{error}</p> : null}
      <Button type="submit" size="sm" disabled={busy || !name.trim() || !prompt.trim()} className="h-7 text-xs">Simpan Jadwal</Button>
    </form>
  );
}
