import { Activity } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { partialLabel } from "@/lib/chat/partial-label";
import type { RunDiagnosis } from "@/lib/chat/run-diagnosis";
import type { ChatDriver } from "@/lib/chat/types";

const copy = {
  id: { open: "Diagnosis run", refresh: "Perbarui diagnosis", loading: "Memuat diagnosis…", error: "Diagnosis gagal dimuat. Coba lagi.",
    wall: "Durasi run", model: "Model", approval: "Persetujuan", tool: "Percobaan tool", calls: "panggilan", decisions: "keputusan",
    pending: "menunggu", attempts: "percobaan", failures: "gagal", fresh: "Token input di luar cache-read", coverage: "panggilan tercatat",
    duration: (seconds: string) => `${seconds} dtk`, unsettled: "Langkah bermasalah", unconfirmed: "belum pasti",
    statuses: { completed: "Selesai", partial: "Selesai sebagian", failed: "Gagal", cancelled: "Dibatalkan", queued: "Dalam antrean",
      running: "Berjalan", waiting_for_approval: "Menunggu persetujuan", waiting_for_input: "Menunggu jawaban", waiting_for_agents: "Menunggu agen" } },
  en: { open: "Diagnose run", refresh: "Refresh diagnosis", loading: "Loading diagnosis…", error: "Could not load diagnosis. Try again.",
    wall: "Run duration", model: "Model", approval: "Approvals", tool: "Tool attempts", calls: "calls", decisions: "decisions",
    pending: "pending", attempts: "attempts", failures: "failed", fresh: "Input outside cache reads", coverage: "calls reported",
    duration: (seconds: string) => `${seconds} s`, unsettled: "Steps with problems", unconfirmed: "unconfirmed",
    statuses: { completed: "Completed", partial: "Partial", failed: "Failed", cancelled: "Cancelled", queued: "Queued",
      running: "Running", waiting_for_approval: "Waiting for approval", waiting_for_input: "Waiting for input", waiting_for_agents: "Waiting for agents" } },
} as const;

type Locale = keyof typeof copy;
type DiagnosisLoader = NonNullable<ChatDriver["runDiagnosis"]>;

function statusText(diagnosis: RunDiagnosis, locale: Locale): string {
  const label = copy[locale];
  if (diagnosis.status === "partial" && diagnosis.partialKind) return partialLabel(diagnosis.partialKind, locale);
  return label.statuses[diagnosis.status as keyof typeof label.statuses] ?? diagnosis.status;
}

/** Tool names and counts only; whether a later step made up for a failure is not recorded, so nothing is claimed about it. */
function unsettledText(diagnosis: RunDiagnosis, locale: Locale): string {
  const label = copy[locale];
  return (diagnosis.unsettledSteps ?? []).map(({ tool, failed, unconfirmed }) => {
    const counts = [failed ? `${failed} ${label.failures}` : "", unconfirmed ? `${unconfirmed} ${label.unconfirmed}` : ""];
    return `${tool} ${counts.filter(Boolean).join(", ")}`;
  }).join(", ");
}

function PhaseDetails({ diagnosis, locale }: { readonly diagnosis: RunDiagnosis; readonly locale: Locale }) {
  const label = copy[locale];
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const time = (ms: number) => label.duration(number.format(ms / 1000));
  const rows = [
    { key: "model", text: label.model, time: diagnosis.modelMs, detail: `${diagnosis.modelCalls} ${label.calls}`,
      extra: diagnosis.modelFailures ? `${diagnosis.modelFailures} ${label.failures}` : undefined },
    { key: "approval", text: label.approval, time: diagnosis.approvalWaitMs, detail: `${diagnosis.approvalCount} ${label.decisions}`,
      extra: diagnosis.pendingApprovals ? `${diagnosis.pendingApprovals} ${label.pending}` : undefined },
    { key: "tool", text: label.tool, time: diagnosis.toolMs, detail: `${diagnosis.toolAttempts} ${label.attempts}` },
  ];
  const status = statusText(diagnosis, locale);
  const unsettled = unsettledText(diagnosis, locale);
  return (
    <dl className="space-y-1.5 text-[11px] tabular-nums">
      <div className="flex justify-between gap-2"><dt>{label.wall}</dt><dd>{time(diagnosis.wallMs)} · {status}</dd></div>
      {unsettled ? (
        <div className="flex justify-between gap-2"><dt className="shrink-0">{label.unsettled}</dt><dd className="min-w-0 break-words text-right">{unsettled}</dd></div>
      ) : null}
      {rows.map(row => (
        <div key={row.key} className="flex justify-between gap-2">
          <dt className={row.key === diagnosis.dominantMeasuredPhase ? "font-semibold" : undefined}>{row.text}</dt>
          <dd className="text-right">{time(row.time)} · {row.detail}{row.extra ? ` · ${row.extra}` : ""}</dd>
        </div>
      ))}
      {diagnosis.freshInputTokens != null ? (
        <div className="flex justify-between gap-2"><dt>{label.fresh}</dt><dd>{number.format(diagnosis.freshInputTokens)}</dd></div>
      ) : null}
      {diagnosis.measuredCalls < diagnosis.modelCalls ? (
        <div className="flex justify-between gap-2"><dt>{label.coverage}</dt><dd>{diagnosis.measuredCalls}/{diagnosis.modelCalls}</dd></div>
      ) : null}
    </dl>
  );
}

export function RunDiagnosisPanel({ runId, load, locale }: { readonly runId: string; readonly load: DiagnosisLoader; readonly locale: Locale }) {
  const label = copy[locale];
  const controller = useRef<AbortController | null>(null);
  const [diagnosis, setDiagnosis] = useState<RunDiagnosis>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => () => controller.current?.abort(), []);

  async function diagnose() {
    const request = new AbortController();
    controller.current = request;
    setLoading(true);
    setFailed(false);
    try {
      const data = await load(runId, request.signal);
      if (!request.signal.aborted) setDiagnosis(data);
    } catch {
      if (!request.signal.aborted) setFailed(true);
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }

  return (
    <div className="mb-2.5 space-y-2 border-b border-border/60 pb-2.5">
      <button type="button" disabled={loading} onClick={() => void diagnose()}
        className="flex w-full items-center gap-2 rounded-xl border border-border bg-background px-3 py-1.5 text-left text-[11px] font-medium text-foreground hover:bg-accent disabled:opacity-50">
        <Activity className="size-3.5 shrink-0" aria-hidden="true" />
        {loading ? label.loading : diagnosis ? label.refresh : label.open}
      </button>
      {failed ? <p role="status" className="text-[11px] text-muted-foreground">{label.error}</p> : null}
      {diagnosis ? <PhaseDetails diagnosis={diagnosis} locale={locale} /> : null}
    </div>
  );
}
