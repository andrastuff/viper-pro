"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { dreaming, type DreamSettings, type DreamWindow, type DreamGateStatus } from "@/lib/memory/dreaming";
import { DreamingSources } from "./DreamingSources";
import { DreamingReviews } from "./DreamingReviews";
import { DreamingAudit } from "./DreamingAudit";
const label = (id: boolean, indonesia: string, english: string) => id ? indonesia : english;
const gateLabels: Record<string, [string, string]> = {
  disabled: ["Nonaktif", "Disabled"], outside_window: ["Di luar jadwal", "Outside schedule"],
  foreground_active: ["Menunggu pekerjaan aktif", "Waiting for active work"], idle_not_reached: ["Menunggu waktu idle", "Waiting for idle time"],
  quota_exhausted: ["Jatah jendela sudah terpakai", "Window quota used"], consent_revoked: ["Model atau izin tidak tersedia", "Model or consent unavailable"],
};
function gateLabel(status: DreamGateStatus, id: boolean) {
  if (status.allowed) return label(id, "Siap", "Ready");
  const translated = gateLabels[status.reason];
  return translated ? translated[id ? 0 : 1] : status.reason;
}

export function DreamingPanel() {
  const { locale } = useI18n();
  const id = locale === "id";
  const [workspace, setWorkspace] = useState("");
  const [settings, setSettings] = useState<DreamSettings | null>(null);
  const [available, setAvailable] = useState(false);
  const [nextWindow, setNextWindow] = useState<DreamWindow | null>(null);
  const [gate, setGate] = useState<DreamGateStatus | null>(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    void dreaming.workspace(abort.signal).then(async result => {
      const loaded = await dreaming.settings(result.workspaceId, abort.signal);
      if (!abort.signal.aborted) { setError(""); setWorkspace(result.workspaceId); setSettings(loaded.settings); setAvailable(loaded.available); setNextWindow(loaded.nextWindow); setGate(loaded.status ?? null); }
    }).catch(() => { if (!abort.signal.aborted) setError(id ? "Dreaming belum tersedia atau gagal dimuat." : "Dreaming is unavailable or could not be loaded."); });
    return () => abort.abort();
  }, [id, reload]);
  return <section className="space-y-4">
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    {error && !settings ? <Button size="sm" variant="outline" onClick={() => { setError(""); setReload(current => current + 1); }}>
      {label(id, "Coba lagi", "Try again")}
    </Button> : null}
    {!settings && !error ? <p role="status" className="text-sm text-muted-foreground">{id ? "Memuat Dreaming…" : "Loading Dreaming…"}</p> : null}
    {settings ? <>
      <DreamingSettings key={settings.revision} workspace={workspace} initial={settings} available={available}
        onSaved={value => { setSettings(value); setNextWindow(null); setReload(current => current + 1); }}
        onConflict={() => { setSettings(null); setError(""); setReload(value => value + 1); }} />
      {nextWindow ? <p className="text-xs text-muted-foreground">{label(id, "Jendela tersimpan berikutnya", "Next saved window")} · {new Date(nextWindow.startsAt).toLocaleString(undefined, { timeZone: settings.schedule.timezone })} – {new Date(nextWindow.endsAt).toLocaleString(undefined, { timeZone: settings.schedule.timezone })} ({settings.schedule.timezone})</p> : null}
      {gate ? <p className="text-xs text-muted-foreground">{label(id, "Status saat ini", "Current status")} · {gateLabel(gate, id)}</p> : null}
      <DreamingSources workspace={workspace} />
      <DreamingReviews workspace={workspace} />
      <DreamingAudit />
    </> : null}
  </section>;
}

function DreamingSettings({ workspace, initial, available, onSaved, onConflict }: {
  workspace: string; initial: DreamSettings; available: boolean; onSaved: (value: DreamSettings) => void; onConflict: () => void;
}) {
  const { locale } = useI18n();
  const id = locale === "id";
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const model = value.model ?? { provider: "antigravity", model: "" };
  const update = (changes: Partial<DreamSettings>) => { setValue(current => ({ ...current, ...changes })); setSaved(false); };
  const save = async () => {
    setBusy(true); setError("");
    try {
      const result = await dreaming.save(workspace, value);
      onSaved(result.settings); setSaved(true);
    } catch (cause) {
      if (cause instanceof Error && cause.message === "HTTP_409") {
        setError(label(id, "Pengaturan berubah, provider belum siap, atau anggaran terlalu kecil. Muat ulang dan periksa koneksi model.", "Settings changed, the provider is unavailable, or the budget is too small. Reload and check the model connection."));
      } else setError(label(id, "Pengaturan belum tersimpan.", "Settings were not saved."));
    } finally { setBusy(false); }
  };
  return <div className="space-y-3">
    <Availability available={available} id={id} />
    <label className="flex items-center gap-2 text-sm font-medium">
      <input type="checkbox" checked={value.enabled} disabled={!available && !value.enabled}
        onChange={event => update({ enabled: event.target.checked, model: value.model ?? model })} />
      {label(id, "Aktifkan Dreaming untuk workspace pribadi", "Enable Dreaming for my private workspace")}
    </label>
    <p className="text-xs text-muted-foreground">{label(id,
      "Hanya percakapan yang dipilih di bawah diproses saat idle. Usulan menunggu persetujuan sebelum menjadi memori.",
      "Only selected conversations are processed while idle. Suggestions require approval before becoming memory.")}</p>
    <SettingsFields value={value} model={model} update={update} id={id} />
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    {saved ? <p role="status" className="text-sm text-emerald-700">{label(id, "Tersimpan.", "Saved.")}</p> : null}
    <div className="flex gap-2">
      <Button size="sm" disabled={busy || (value.enabled && (!available || !model.model.trim()))} onClick={() => void save()}>
        {busy ? label(id, "Memeriksa model…", "Checking model…") : label(id, "Simpan", "Save")}
      </Button>
      {error ? <Button size="sm" variant="outline" onClick={onConflict}>{label(id, "Muat ulang", "Reload")}</Button> : null}
    </div>
  </div>;
}

function Availability({ available, id }: { available: boolean; id: boolean }) {
  if (available) return null;
  return <p className="rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground">
    {id ? "Dreaming belum diaktifkan di server. Pengaturan dan review tetap dapat dilihat." : "Dreaming is not enabled on the server. Settings and reviews remain available."}
  </p>;
}

function SettingsFields({ value, model, update, id }: { value: DreamSettings; model: NonNullable<DreamSettings["model"]>;
  update: (changes: Partial<DreamSettings>) => void; id: boolean }) {
  return <>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-sm">Provider
        <select className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" value={model.provider}
          onChange={event => update({ model: { provider: event.target.value, model: "" } })}>
          <option value="antigravity">Antigravity · Google AI</option><option value="chatgpt">ChatGPT</option>
          <option value="anthropic">Anthropic</option><option value="gemini">Gemini API</option>
          <option value="openai">OpenAI API</option><option value="qwen">Qwen · DashScope</option>
          <option value="ollama">Ollama · Local</option>
        </select>
      </label>
      <label className="text-sm">Model ID
        <input className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" maxLength={128}
          value={model.model} onChange={event => update({ model: { ...model, model: event.target.value } })} placeholder="gemini-…" />
      </label>
    </div>
    <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
      {id ? "Saat aktif, cuplikan percakapan pilihan dikirim ke provider model. Menyimpan pengaturan aktif menguji model dengan data sintetis dan dapat menggunakan kuota." : "When enabled, excerpts from selected conversations are sent to the model provider. Saving enabled settings tests the model with synthetic data and may use quota."}
    </p>
    <div className="grid gap-3 sm:grid-cols-3">
      {(["startTime", "endTime"] as const).map(field => <label key={field} className="text-sm">
        {field === "startTime" ? (id ? "Mulai" : "Start") : (id ? "Selesai" : "End")}
        <input type="time" className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" value={value.schedule[field]}
          onChange={event => update({ schedule: { ...value.schedule, [field]: event.target.value } })} />
      </label>)}
      <label className="text-sm">{id ? "Zona waktu" : "Time zone"}
        <input className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" value={value.schedule.timezone}
          placeholder="Asia/Jakarta" onChange={event => update({ schedule: { ...value.schedule, timezone: event.target.value } })} />
      </label>
    </div>
    <label className="block text-sm">{id ? "Batas token per run" : "Token limit per run"}
      <input type="number" min={1} max={8000} className="ml-2 w-28 rounded-lg border border-border bg-background px-2 py-1"
        value={value.maxTokensPerRun} onChange={event => update({ maxTokensPerRun: Number(event.target.value) })} />
    </label>
    <p className="text-xs text-muted-foreground">{label(id, "Perkiraan biaya uang tidak tersedia. Penggunaan bergantung pada provider dan model.", "A monetary cost estimate is unavailable. Usage depends on the provider and model.")}</p>
    <ScheduleDays value={value} update={update} id={id} />
  </>;
}

function ScheduleDays({ value, update, id }: { value: DreamSettings; update: (changes: Partial<DreamSettings>) => void; id: boolean }) {
  const names = id ? ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"] : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const toggle = (day: number, checked: boolean) => {
    const days = checked ? [...value.schedule.daysOfWeek, day] : value.schedule.daysOfWeek.filter(item => item !== day);
    update({ schedule: { ...value.schedule, daysOfWeek: days } });
  };
  return <fieldset className="space-y-2">
    <legend className="text-sm">{label(id, "Hari aktif", "Active days")}</legend>
    <div className="flex flex-wrap gap-3">{names.map((name, day) => <label key={name} className="flex items-center gap-1 text-xs">
      <input type="checkbox" checked={value.schedule.daysOfWeek.includes(day)}
        disabled={value.schedule.daysOfWeek.length === 1 && value.schedule.daysOfWeek.includes(day)}
        onChange={event => toggle(day, event.target.checked)} />{name}
    </label>)}</div>
    <label className="block text-sm">{label(id, "Minimal idle (menit)", "Minimum idle (minutes)")}
      <input type="number" min={1} max={240} className="ml-2 w-20 rounded-lg border border-border bg-background px-2 py-1"
        value={value.schedule.minIdleMinutes} onChange={event => update({ schedule: { ...value.schedule, minIdleMinutes: Number(event.target.value) } })} />
    </label>
  </fieldset>;
}
