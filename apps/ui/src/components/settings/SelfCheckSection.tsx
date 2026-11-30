"use client";

import * as React from "react";
import { Activity, CheckCheck, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { readBrowserToken } from "@/lib/auth/session";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { SettingsCard } from "./settings-ui";

/**
 * Settings > Self-check: what Viper noticed about ITSELF (failing tools, token leaks, loops, model errors), so the owner can
 * audit it and mark it done. Backend: apps/core/src/runtime/self-check (GET /api/pro/self-check, POST .../:id/resolve,
 * POST .../resolve-all). A resolved anomaly is no longer announced to the next run.
 */
export interface SelfCheckAnomaly {
  readonly id: string;
  readonly runId: string;
  readonly kind: "tool_error" | "token_leak" | "loop" | "model_error";
  readonly severity: "warn" | "critical";
  readonly summary: string;
  readonly at: string;
  readonly notifiedAt?: string;
  readonly resolvedAt?: string;
}
type Load = { readonly kind: "loading" } | { readonly kind: "failed" } | { readonly kind: "ready"; readonly anomalies: readonly SelfCheckAnomaly[] };

const COPY = {
  id: {
    title: "Self-check", desc: "Ketidakwajaran yang Viper deteksi pada dirinya sendiri saat bekerja. Audit, lalu tandai selesai; yang sudah ditandai tidak diumumkan lagi ke run berikutnya.",
    open: "Belum diaudit", all: "Semua", resolveAll: "Tandai semua sudah diaudit", resolve: "Sudah diaudit", refresh: "Muat ulang",
    empty: "Tidak ada ketidakwajaran yang perlu diaudit.", emptyAll: "Belum ada catatan.", failed: "Gagal memuat catatan self-check.",
    critical: "kritis", notified: "sudah diberitahukan ke run berikutnya", resolved: "diaudit",
    kinds: { tool_error: "Error tool", token_leak: "Kebocoran token", loop: "Loop", model_error: "Error model" },
  },
  en: {
    title: "Self-check", desc: "Anomalies Viper noticed about itself while working. Audit them, then mark them done; resolved ones are not announced to the next run.",
    open: "Needs audit", all: "All", resolveAll: "Mark all audited", resolve: "Audited", refresh: "Reload",
    empty: "Nothing needs an audit.", emptyAll: "No records yet.", failed: "Could not load self-check records.",
    critical: "critical", notified: "announced to the next run", resolved: "audited",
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

function useAnomalies(): [Load, () => void] {
  const [load, setLoad] = React.useState<Load>({ kind: "loading" });
  const [version, setVersion] = React.useState(0);
  React.useEffect(() => {
    let live = true;
    void call("").then(async (res) => {
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { anomalies?: SelfCheckAnomaly[] };
      if (live) setLoad({ kind: "ready", anomalies: body.anomalies ?? [] });
    }).catch(() => { if (live) setLoad({ kind: "failed" }); });
    return () => { live = false; };
  }, [version]);
  return [load, () => setVersion((value) => value + 1)];
}

function AnomalyRow({ item, copy, onResolve }: {
  readonly item: SelfCheckAnomaly; readonly copy: (typeof COPY)["id" | "en"]; readonly onResolve: (id: string) => void;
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
          {item.resolvedAt ? <span>· {copy.resolved}</span> : item.notifiedAt ? <span>· {copy.notified}</span> : null}
        </div>
        <p className="break-words text-sm">{item.summary}</p>
      </div>
      {item.resolvedAt ? null : (
        <Button type="button" variant="outline" size="sm" onClick={() => onResolve(item.id)}>{copy.resolve}</Button>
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
          {shown.map((item) => <AnomalyRow key={item.id} item={item} copy={copy} onResolve={(id) => act(`/${id}/resolve`)} />)}
        </ul>
      </div>
    </SettingsCard>
  );
}
