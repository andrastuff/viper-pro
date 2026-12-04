"use client";

import * as React from "react";
import { Activity, CheckCheck, RefreshCw, Stethoscope } from "lucide-react";
import { Button } from "@/components/ui/button";
import { readBrowserToken } from "@/lib/auth/session";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { SettingsCard } from "./settings-ui";

/**
 * Settings > Self-check: what Viper noticed about ITSELF (failing tools, token leaks, loops, model errors). "Audit oleh Viper"
 * opens a new chat with an audit prompt (not sent: the owner presses send), in which Viper investigates and closes the anomaly
 * with self_check_resolve (verdict, finding, proposed fix). The owner can still mark one audited by hand. Backend: apps/core/src/runtime/self-check (GET /api/pro/self-check, POST .../:id/resolve,
 * POST .../resolve-all). A resolved anomaly is no longer announced to the next run.
 */
export interface SelfCheckAnomaly {
  readonly id: string;
  readonly runId: string;
  readonly kind: "tool_error" | "token_leak" | "loop" | "model_error";
  readonly severity: "warn" | "critical";
  readonly summary: string;
  readonly at: string;
  readonly appVersion?: string;
  readonly notifiedAt?: string;
  readonly resolvedAt?: string;
  readonly resolvedBy?: "viper" | "owner";
  readonly audit?: { readonly verdict: string; readonly finding: string; readonly proposedFix?: string };
}
type Load =
  | { readonly kind: "loading" }
  | { readonly kind: "failed" }
  | { readonly kind: "ready"; readonly anomalies: readonly SelfCheckAnomaly[]; readonly currentVersion?: string };

const COPY = {
  id: {
    title: "Self-check", desc: "Ketidakwajaran yang Viper deteksi pada dirinya sendiri saat bekerja. Hanya dicatat di sini, tidak pernah dimasukkan ke chat, jadi tidak memakan token. Minta Viper mengaudit, atau tandai sendiri.",
    open: "Belum diaudit", all: "Semua", resolveAll: "Tandai semua sudah diaudit", resolve: "Sudah diaudit", refresh: "Muat ulang",
    empty: "Tidak ada ketidakwajaran yang perlu diaudit.", emptyAll: "Belum ada catatan.", failed: "Gagal memuat catatan self-check.",
    critical: "kritis", stale: "versi lama", notified: "sudah diberitahukan ke run berikutnya", resolved: "diaudit",
    audit: "Audit oleh Viper", byViper: "diaudit oleh Viper", byOwner: "ditandai oleh Anda", fix: "Usulan perbaikan",
    verdicts: { expected: "disengaja / wajar", viper_bug: "bug Viper", environment: "lingkungan", provider: "provider model", user_task: "tugas pengguna" },
    kinds: { tool_error: "Error tool", token_leak: "Kebocoran token", loop: "Loop", model_error: "Error model" },
  },
  en: {
    title: "Self-check", desc: "Anomalies Viper noticed about itself while working. Recorded here only, never added to the chat, so they cost no tokens. Ask Viper to audit one, or mark it yourself.",
    open: "Needs audit", all: "All", resolveAll: "Mark all audited", resolve: "Audited", refresh: "Reload",
    empty: "Nothing needs an audit.", emptyAll: "No records yet.", failed: "Could not load self-check records.",
    critical: "critical", stale: "prior version", notified: "announced to the next run", resolved: "audited",
    audit: "Audit by Viper", byViper: "audited by Viper", byOwner: "marked by you", fix: "Proposed fix",
    verdicts: { expected: "expected", viper_bug: "Viper bug", environment: "environment", provider: "model provider", user_task: "user task" },
    kinds: { tool_error: "Tool error", token_leak: "Token leak", loop: "Loop", model_error: "Model error" },
  },
} as const;

export function selfCheckApiBase() {
  return `${(process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api").replace(/\/$/, "")}/api/pro/self-check`;
}

async function call(path: string, method: "GET" | "POST" = "GET"): Promise<Response> {
  const token = readBrowserToken();
  return fetch(`${selfCheckApiBase()}${path}`, { method, cache: "no-store", headers: token ? { Authorization: `Bearer ${token}` } : {} });
}

/** The prompt Viper gets for an audit: investigate with evidence, close with self_check_resolve, propose but never apply a fix. */
export function auditPrompt(item: SelfCheckAnomaly): string {
  return [`Audit anomali self-check ${item.id} (${item.kind}, run ${item.runId}, ${item.at}):`, `"${item.summary}"`, "",
    `Selidiki dengan bukti: viper_usage dengan runId ${item.runId} (includeEvents dan includeTools), lalu baris viper_self_check / `
    + "viper_prompt_prefix_break / viper_anthropic_cache_write di .viper/logs/core.log bila relevan.",
    "Tentukan putusan (expected, viper_bug, environment, provider, user_task), jelaskan temuan dan akar masalahnya, dan usulkan perbaikan konkret bila perlu.",
    "Jangan mengubah kode, konfigurasi, atau data selama audit. Tutup dengan self_check_resolve (id, verdict, finding, proposedFix), lalu ringkas hasilnya untuk saya."].join("\n");
}

/** A fresh chat (not the last one) with the audit prompt in the composer; the owner reviews and sends it. */
function startAudit(item: SelfCheckAnomaly) {
  try { localStorage.removeItem("viper:last_conversation_id"); } catch { /* storage unavailable */ }
  // A full navigation on purpose: router.push would keep the open conversation's state and the composer would not read ?prompt.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign(`/chat?prompt=${encodeURIComponent(auditPrompt(item))}`);
}

function AuditInfo({ item, copy }: { readonly item: SelfCheckAnomaly; readonly copy: (typeof COPY)["id" | "en"] }) {
  if (!item.audit) return null;
  const verdict = copy.verdicts[item.audit.verdict as keyof typeof copy.verdicts] ?? item.audit.verdict;
  return (
    <div className="mt-1 space-y-1 rounded-lg bg-muted/50 p-2 text-sm">
      <p><span className="font-medium">{verdict}:</span> {item.audit.finding}</p>
      {item.audit.proposedFix ? <p><span className="font-medium">{copy.fix}:</span> {item.audit.proposedFix}</p> : null}
    </div>
  );
}

function useAnomalies(): [Load, () => void] {
  const [load, setLoad] = React.useState<Load>({ kind: "loading" });
  const [version, setVersion] = React.useState(0);
  React.useEffect(() => {
    let live = true;
    void call("").then(async (res) => {
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { anomalies?: SelfCheckAnomaly[]; currentVersion?: string };
      if (live) setLoad({ kind: "ready", anomalies: body.anomalies ?? [], currentVersion: body.currentVersion });
    }).catch(() => { if (live) setLoad({ kind: "failed" }); });
    return () => { live = false; };
  }, [version]);
  return [load, () => setVersion((value) => value + 1)];
}

function Status({ item, copy }: { readonly item: SelfCheckAnomaly; readonly copy: (typeof COPY)["id" | "en"] }) {
  if (item.resolvedAt) return <span>· {item.resolvedBy === "viper" ? copy.byViper : item.resolvedBy === "owner" ? copy.byOwner : copy.resolved}</span>;
  return item.notifiedAt ? <span>· {copy.notified}</span> : null;
}

function VersionBadge({ item, currentVersion, staleCopy }: {
  readonly item: SelfCheckAnomaly; readonly currentVersion?: string; readonly staleCopy: string;
}) {
  const isStale = Boolean(currentVersion && item.appVersion !== currentVersion);
  const label = isStale
    ? (item.appVersion ? `v${item.appVersion} · ${staleCopy}` : staleCopy)
    : (item.appVersion ? `v${item.appVersion}` : undefined);
  if (!label) return null;
  return (
    <span className={cn("rounded px-1.5 py-0.5 text-[11px]", isStale ? "bg-amber-500/10 text-amber-700 dark:text-amber-300" : "bg-muted text-muted-foreground")}>
      {label}
    </span>
  );
}

function AnomalyRow({ item, currentVersion, copy, onResolve }: {
  readonly item: SelfCheckAnomaly; readonly currentVersion?: string; readonly copy: (typeof COPY)["id" | "en"]; readonly onResolve: (id: string) => void;
}) {
  const when = new Date(item.at).toLocaleString();
  return (
    <li className={cn("flex items-start gap-3 rounded-xl border border-border/70 p-3", item.resolvedAt && "opacity-60")}>
      <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", item.severity === "critical" ? "bg-destructive" : "bg-amber-500")} />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{copy.kinds[item.kind]}</span>
          {item.severity === "critical" ? <span className="text-destructive">{copy.critical}</span> : null}
          <span>{when}</span>
          <span className="font-mono">{item.runId.slice(-8)}</span>
          <VersionBadge item={item} currentVersion={currentVersion} staleCopy={copy.stale} />
          <Status item={item} copy={copy} />
        </div>
        <p className="break-words text-sm">{item.summary}</p>
        <AuditInfo item={item} copy={copy} />
      </div>
      {item.resolvedAt ? null : (
        <div className="flex shrink-0 flex-col gap-1.5 sm:flex-row">
          <Button type="button" size="sm" onClick={() => startAudit(item)}><Stethoscope />{copy.audit}</Button>
          <Button type="button" variant="outline" size="sm" onClick={() => onResolve(item.id)}>{copy.resolve}</Button>
        </div>
      )}
    </li>
  );
}

function Toolbar({ copy, showAll, setShowAll, openCount, total, reload, resolveAll }: {
  readonly copy: (typeof COPY)["id" | "en"]; readonly showAll: boolean; readonly setShowAll: (value: boolean) => void;
  readonly openCount: number; readonly total: number; readonly reload: () => void; readonly resolveAll: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" variant={showAll ? "outline" : "default"} onClick={() => setShowAll(false)}>{copy.open} ({openCount})</Button>
      <Button type="button" size="sm" variant={showAll ? "default" : "outline"} onClick={() => setShowAll(true)}>{copy.all} ({total})</Button>
      <Button type="button" size="sm" variant="ghost" onClick={reload} aria-label={copy.refresh}><RefreshCw /></Button>
      {openCount > 0 ? (
        <Button type="button" size="sm" variant="outline" className="ml-auto" onClick={resolveAll}><CheckCheck />{copy.resolveAll}</Button>
      ) : null}
    </div>
  );
}

function emptyText(load: Load, shown: number, showAll: boolean, copy: (typeof COPY)["id" | "en"]): string | undefined {
  if (load.kind !== "ready" || shown > 0) return undefined;
  return showAll ? copy.emptyAll : copy.empty;
}

export function SelfCheckSection() {
  const { locale } = useI18n();
  const copy = COPY[locale === "en" ? "en" : "id"];
  const [load, reload] = useAnomalies();
  const [showAll, setShowAll] = React.useState(false);
  const act = (path: string) => { void call(path, "POST").finally(reload); };
  const anomalies = load.kind === "ready" ? load.anomalies : [];
  const currentVersion = load.kind === "ready" ? load.currentVersion : undefined;
  const open = anomalies.filter((item) => !item.resolvedAt);
  const shown = showAll ? anomalies : open;
  return (
    <SettingsCard id="self-check" icon={<Activity />} title={copy.title} description={copy.desc}>
      <div className="space-y-3">
        <Toolbar copy={copy} showAll={showAll} setShowAll={setShowAll} openCount={open.length} total={anomalies.length}
          reload={reload} resolveAll={() => act("/resolve-all")} />
        {load.kind === "failed" ? <p className="text-sm text-destructive">{copy.failed}</p> : null}
        {emptyText(load, shown.length, showAll, copy) ? <p className="text-sm text-muted-foreground">{emptyText(load, shown.length, showAll, copy)}</p> : null}
        <ul className="space-y-2">
          {shown.map((item) => <AnomalyRow key={item.id} item={item} currentVersion={currentVersion} copy={copy} onResolve={(id) => act(`/${id}/resolve`)} />)}
        </ul>
      </div>
    </SettingsCard>
  );
}
