"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { dreaming, type DreamCursor, type DreamDigest, type DreamProposal, type DreamRun } from "@/lib/memory/dreaming";
import { DreamingEvidence } from "./DreamingEvidence";
const label = (id: boolean, indonesia: string, english: string) => id ? indonesia : english;
function reviewPayload(action: "accept" | "reject" | "acknowledge", preference: boolean, project: string, title: string, reason: string) {
  if (action !== "accept") return { reason };
  return preference ? {} : { project, title };
}
const invalidProject = (project: string, title: string) =>
  !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(project) || title.trim().length < 3;
function ActionWarning({ item }: { item: DreamProposal }) {
  if (item.candidate.action === "propose") return null;
  return <p className="text-xs text-amber-700">{item.candidate.action}{item.candidate.expiresAt ? ` · ${item.candidate.expiresAt}` : ""}
    {item.candidate.relatedMemory ? ` · ${item.candidate.relatedMemory.kind}: ${item.candidate.relatedMemory.id}` : ""}</p>;
}
function PrimaryReviewButton({ reviewOnly, disabled, id, run }: {
  reviewOnly: boolean; disabled: boolean; id: boolean; run: (action: "accept" | "acknowledge") => void;
}) {
  return <Button size="sm" disabled={disabled} onClick={() => run(reviewOnly ? "acknowledge" : "accept")}>
    {reviewOnly ? label(id, "Tandai ditinjau", "Mark reviewed") : label(id, "Terima", "Accept")}
  </Button>;
}

export function DreamingReviews({ workspace }: { workspace: string }) {
  const { locale } = useI18n();
  const id = locale === "id";
  const [items, setItems] = useState<DreamProposal[]>([]);
  const [cursor, setCursor] = useState<DreamCursor | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [runs, setRuns] = useState<DreamRun[]>([]);

  useEffect(() => {
    const abort = new AbortController();
    void dreaming.runs(workspace, undefined, abort.signal).then(async page => {
      const batches = await Promise.all(page.items.map(run => dreaming.proposals(workspace, run.id, abort.signal)));
      if (!abort.signal.aborted) { setItems(batches.flatMap(batch => batch.items)); setRuns(page.items); setCursor(page.next); setLoading(false); }
    }).catch(() => { if (!abort.signal.aborted) { setError(label(id, "Gagal memuat usulan.", "Could not load suggestions.")); setLoading(false); } });
    return () => abort.abort();
  }, [workspace, id]);

  const loadMore = async () => {
    if (!cursor) return;
    setMore(true);
    try {
      const page = await dreaming.runs(workspace, cursor);
      const batches = await Promise.all(page.items.map(run => dreaming.proposals(workspace, run.id)));
      setItems(current => [...current, ...batches.flatMap(batch => batch.items)]);
      setRuns(current => [...current, ...page.items]);
      setCursor(page.next);
    } catch { setError(label(id, "Gagal memuat usulan.", "Could not load suggestions.")); }
    finally { setMore(false); }
  };
  return <section className="space-y-2 border-t border-border pt-4">
    <h4 className="text-sm font-medium">{label(id, "Usulan memori", "Memory suggestions")}</h4>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    {loading ? <p role="status" className="text-sm text-muted-foreground">{label(id, "Memuat…", "Loading…")}</p> : null}
    {!loading && !items.length && !error ? <p className="text-sm text-muted-foreground">{label(id, "Belum ada usulan.", "No suggestions yet.")}</p> : null}
    <div className="space-y-2">{items.map(item => <ReviewCard key={item.candidate.id} workspace={workspace} item={item}
      onChange={updated => setItems(current => current.map(row => row.candidate.id === updated.candidate.id ? updated : row))} />)}</div>
    {runs.length ? <details className="text-sm"><summary className="cursor-pointer font-medium">{label(id, "Status dan ringkasan run", "Run status and digests")}</summary>
      <ul className="mt-2 space-y-2">{runs.map(run => <RunDetails key={run.id} workspace={workspace} run={run} />)}</ul>
    </details> : null}
    {cursor ? <Button size="sm" variant="outline" disabled={more} onClick={() => void loadMore()}>{label(id, "Muat riwayat", "Load history")}</Button> : null}
  </section>;
}

function RunDetails({ workspace, run }: { workspace: string; run: DreamRun }) {
  const { locale } = useI18n();
  const [detail, setDetail] = useState<DreamDigest | null>(null);
  const [status, setStatus] = useState(run.status);
  const [error, setError] = useState("");
  const show = async () => {
    try { const result = await dreaming.run(workspace, run.id); setDetail(result.digest); setStatus(result.run.status); }
    catch { setError(locale === "id" ? "Gagal memuat ringkasan." : "Could not load digest."); }
  };
  const cancel = async () => {
    try { await dreaming.cancel(workspace, run.id); setStatus("cancelled"); }
    catch { setError(locale === "id" ? "Run tidak dapat dihentikan." : "Could not stop the run."); }
  };
  return <li className="rounded-lg border border-border p-2">
    <div className="flex flex-wrap items-center gap-2">
      <span>{new Date(run.updatedAt).toLocaleString()} · {status}{run.reason ? ` · ${run.reason}` : ""}</span>
      <Button size="sm" variant="ghost" onClick={() => void show()}>{locale === "id" ? "Lihat" : "View"}</Button>
      {status === "running" ? <Button size="sm" variant="outline" onClick={() => void cancel()}>{locale === "id" ? "Hentikan" : "Stop"}</Button> : null}
    </div>
    {detail ? <p className="mt-1 text-xs">{detail.summary} · {detail.modelCalls} calls · {detail.tokens ?? "?"} tokens</p> : null}
    {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
  </li>;
}

function ReviewCard({ workspace, item, onChange }: { workspace: string; item: DreamProposal; onChange: (item: DreamProposal) => void }) {
  const { locale } = useI18n();
  const id = locale === "id";
  const [project, setProject] = useState("");
  const [title, setTitle] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = item.candidate.state === "pending";
  const preference = item.candidate.kind === "preference";
  const reviewOnly = item.candidate.action !== "propose";
  const run = async (action: "accept" | "reject" | "acknowledge") => {
    setBusy(true); setError("");
    try {
      const payload = reviewPayload(action, preference, project, title, reason);
      const response = await dreaming.review(workspace, item, action, payload);
      onChange(response.proposal);
    } catch (cause) {
      setError(cause instanceof Error && cause.message === "HTTP_409"
        ? label(id, "Usulan berubah, sumber dicabut, atau judul sudah ada. Muat ulang pengaturan.", "The suggestion changed, a source was revoked, or the title exists. Reopen settings.")
        : label(id, "Keputusan belum tersimpan.", "Decision was not saved."));
    } finally { setBusy(false); }
  };
  return <div className="space-y-2 rounded-xl border border-border p-3 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="font-medium">{item.candidate.kind}</span>
      <span className="text-xs text-muted-foreground">{item.candidate.state}</span>
    </div>
    <p className="break-words">{item.candidate.summary}</p>
    <ActionWarning item={item} />
    <p className="text-xs text-muted-foreground">{item.rationale}</p>
    <DreamingEvidence workspace={workspace} proposal={item} />
    {pending && !preference && !reviewOnly ? <div className="grid gap-2 sm:grid-cols-2">
      <label className="text-xs">{label(id, "ID proyek", "Project ID")}
        <input className="mt-1 w-full rounded-lg border border-border bg-background px-2 py-1.5" value={project} maxLength={48}
          onChange={event => setProject(event.target.value)} placeholder="my-project" />
      </label>
      <label className="text-xs">{label(id, "Judul memori", "Memory title")}
        <input className="mt-1 w-full rounded-lg border border-border bg-background px-2 py-1.5" value={title} maxLength={160}
          onChange={event => setTitle(event.target.value)} />
      </label>
    </div> : null}
    {pending ? <label className="block text-xs">{label(id, "Alasan penolakan (opsional)", "Rejection reason (optional)")}
      <input className="mt-1 w-full rounded-lg border border-border bg-background px-2 py-1.5" value={reason} maxLength={600}
        onChange={event => setReason(event.target.value)} />
    </label> : null}
    {error ? <p role="alert" className="text-destructive">{error}</p> : null}
    {pending ? <div className="flex gap-2">
      <PrimaryReviewButton id={id} reviewOnly={reviewOnly} disabled={busy || (!reviewOnly && !preference && invalidProject(project, title))}
        run={action => void run(action)} />
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void run("reject")}>{label(id, "Tolak", "Reject")}</Button>
    </div> : null}
  </div>;
}
