"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { InfoPopover } from "@/components/ui/info-popover";
import { useI18n } from "@/lib/i18n";
import { dreamingAudit, type AuditReport, type AuditSettings, type DreamRun } from "@/lib/memory/dreaming";

function AuditHeader({ isId }: { isId: boolean }) {
  const title = isId ? "Audit instalasi · Operator" : "Installation audit · Operator";
  const desc = isId
    ? "Menampilkan ringkasan kesehatan layanan dan riwayat Dreaming untuk operator tanpa membaca isi pesan pengguna."
    : "Shows service-health summaries and Dreaming history for operators without reading user message content.";
  return (
    <div className="flex items-center gap-1.5">
      <h4 className="text-sm font-medium">{title}</h4>
      <InfoPopover title={title} description={desc} />
    </div>
  );
}

export function DreamingAudit() {
  const { locale } = useI18n();
  const [settings, setSettings] = useState<AuditSettings | null>(null);
  const [report, setReport] = useState<AuditReport | null>(null);
  const [runs, setRuns] = useState<DreamRun[]>([]);
  const [error, setError] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    void dreamingAudit.settings(abort.signal).then(async configured => {
      const [result, history] = await Promise.all([
        configured.settings.enabled ? dreamingAudit.report(abort.signal) : Promise.resolve(null),
        dreamingAudit.runs(abort.signal),
      ]);
      return { configured, result, history };
    }).then(({ configured, result, history }) => {
        if (!abort.signal.aborted) { setSettings(configured.settings); setReport(result); setRuns(history.items); }
      }).catch(reason => {
        if (!abort.signal.aborted && !(reason instanceof Error && (reason.message === "HTTP_403" || reason.message === "HTTP_404"))) setError(true);
      });
    return () => abort.abort();
  }, []);
  if (!settings) return error ? <p role="alert" className="text-sm text-destructive">{locale === "id" ? "Audit operator tidak dapat dimuat." : "Could not load operator audit."}</p> : null;
  return <section className="space-y-3 border-t border-border pt-4">
    <AuditHeader isId={locale === "id"} />
    {error ? <p role="alert" className="text-sm text-destructive">{locale === "id" ? "Audit operator tidak dapat dimuat." : "Could not load operator audit."}</p> : null}
    <p className="text-xs text-muted-foreground">{locale === "id"
      ? "Ringkasan status layanan seluruh instalasi. Isi pesan dan argumen tool tidak digunakan."
      : "Status summary for this installation. Message content and tool arguments are excluded."}</p>
    <AuditControls key={settings.revision} settings={settings} onSaved={value => {
      setSettings(value);
      if (value.enabled) void dreamingAudit.report().then(setReport).catch(() => setError(true));
      else setReport(null);
    }} />
    {report ? <><AuditStats report={report} /><AuditCandidates /></> : null}
    <AuditHistory runs={runs} />
  </section>;
}

function AuditCandidates() {
  const { locale } = useI18n();
  const [items, setItems] = useState<Awaited<ReturnType<typeof dreamingAudit.candidates>>["candidates"]>([]);
  const [error, setError] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    void dreamingAudit.candidates(abort.signal).then(result => { if (!abort.signal.aborted) setItems(result.candidates); })
      .catch(() => { if (!abort.signal.aborted) setError(true); });
    return () => abort.abort();
  }, []);
  return <div className="space-y-2 text-sm">
    <p className="font-medium">{locale === "id" ? "Kandidat investigasi" : "Investigation candidates"}</p>
    <p className="text-xs text-muted-foreground">{locale === "id" ? "Temuan perlu direproduksi dan ditinjau operator sebelum menjadi proposal evolution." : "Findings must be reproduced and reviewed by an operator before becoming evolution proposals."}</p>
    {items.map(item => <div key={item.fingerprint} className="rounded-lg border border-border p-2">
      <p>{item.kind} · {item.count} / {item.total}</p>
      <p className="text-xs text-muted-foreground">{item.goal}</p>
      <ul className="list-inside list-disc text-xs text-muted-foreground">{item.acceptance.map(point => <li key={point}>{point}</li>)}</ul>
    </div>)}
    {error ? <p role="alert" className="text-destructive">{locale === "id" ? "Kandidat tidak dapat dimuat." : "Could not load candidates."}</p> : null}
  </div>;
}

function AuditControls({ settings, onSaved }: { settings: AuditSettings; onSaved: (value: AuditSettings) => void }) {
  const { locale } = useI18n();
  const [value, setValue] = useState(settings);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const save = async () => {
    setBusy(true); setError(false);
    try { onSaved((await dreamingAudit.save(value)).settings); }
    catch { setError(true); }
    finally { setBusy(false); }
  };
  return <div className="space-y-2">
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={value.enabled} onChange={event => setValue({ ...value, enabled: event.target.checked })} />
      {locale === "id" ? "Jadwalkan audit" : "Schedule audit"}
    </label>
    <div className="grid gap-2 sm:grid-cols-3">
      {(["startTime", "endTime"] as const).map(field => <label key={field} className="text-xs">
        {field === "startTime" ? (locale === "id" ? "Mulai" : "Start") : (locale === "id" ? "Selesai" : "End")}
        <input type="time" className="mt-1 w-full rounded-lg border border-border bg-background px-2 py-1.5"
          value={value.schedule[field]} onChange={event => setValue({ ...value, schedule: { ...value.schedule, [field]: event.target.value } })} />
      </label>)}
      <label className="text-xs">{locale === "id" ? "Zona waktu" : "Time zone"}
        <input className="mt-1 w-full rounded-lg border border-border bg-background px-2 py-1.5" value={value.schedule.timezone}
          onChange={event => setValue({ ...value, schedule: { ...value.schedule, timezone: event.target.value } })} />
      </label>
    </div>
    {error ? <p role="alert" className="text-xs text-destructive">{locale === "id" ? "Pengaturan belum tersimpan. Muat ulang dan coba lagi." : "Settings were not saved. Reload and try again."}</p> : null}
    <Button size="sm" variant="outline" disabled={busy} onClick={() => void save()}>{locale === "id" ? "Simpan audit" : "Save audit"}</Button>
  </div>;
}

function AuditStats({ report }: { report: AuditReport }) {
  const { locale } = useI18n();
  return <div className="space-y-2 rounded-xl border border-border p-3 text-sm">
    <p className="text-xs text-muted-foreground">{new Date(report.from).toLocaleString()} – {new Date(report.to).toLocaleString()} · {report.version}</p>
    {report.findings.map(item => <div key={item.fingerprint} className="space-y-1">
      <div className="flex justify-between gap-2">
        <span>{item.kind}</span><span>{item.count} / {item.total} {item.sufficientSample ? "" : (locale === "id" ? "· sampel kecil" : "· small sample")}</span>
      </div>
      {item.count ? <p className="text-xs text-muted-foreground">{item.recommendation}</p> : null}
    </div>)}
    <p className="text-xs text-muted-foreground">{locale === "id"
      ? "Angka adalah jumlah kejadian, bukan kesimpulan tren. Kategori restart menunjukkan hasil pemanggilan tool, bukan hasil restart layanan. Penyebab detail belum tersedia."
      : "Counts are observations, not trends. Restart counts describe tool-call outcomes, not service restart outcomes. Detailed causes are unavailable."}</p>
    {report.truncated ? <p className="text-xs text-muted-foreground">{locale === "id" ? "Data dibatasi pada 1.000 kejadian terbaru per kategori." : "Data is limited to the latest 1,000 events per category."}</p> : null}
  </div>;
}

function AuditHistory({ runs }: { runs: DreamRun[] }) {
  const { locale } = useI18n();
  const [summary, setSummary] = useState<AuditReport | null>(null);
  const [error, setError] = useState(false);
  const open = async (id: string) => {
    try {
      const result = await dreamingAudit.run(id);
      const parsed = result.digest ? JSON.parse(result.digest.summary) as AuditReport : null;
      if (parsed && !Array.isArray(parsed.findings)) throw new Error("Invalid audit digest");
      setSummary(parsed); setError(false);
    }
    catch { setError(true); }
  };
  return <div className="space-y-2 text-sm">
    <p className="font-medium">{locale === "id" ? "Riwayat audit" : "Audit history"}</p>
    {runs.map(run => <button key={run.id} className="block text-left hover:underline" onClick={() => void open(run.id)}>
      {new Date(run.updatedAt).toLocaleString()} · {run.status}{run.reason ? ` · ${run.reason}` : ""}
    </button>)}
    {summary ? <AuditStats report={summary} /> : null}
    {error ? <p role="alert" className="text-destructive">{locale === "id" ? "Ringkasan tidak tersedia." : "Digest unavailable."}</p> : null}
  </div>;
}
