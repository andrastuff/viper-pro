"use client";

import * as React from "react";
import { Activity, CheckCircle2, Play, XCircle } from "lucide-react";
import { readBrowserToken } from "@/lib/auth/session";
import { cn } from "@/lib/utils";

interface BenchmarkCaseResult {
  readonly id: string;
  readonly category: string;
  readonly passed: boolean;
  readonly detail: string;
  readonly durationMs: number;
}

interface BenchmarkReport {
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
  readonly passRate: number;
  readonly totalDurationMs: number;
  readonly ranAt?: string;
  readonly results: readonly BenchmarkCaseResult[];
}

interface EvalCostMetric {
  readonly label: string;
  readonly value: string;
}

const EFFICIENCY_METRICS: readonly EvalCostMetric[] = [
  { label: "Pre-Turn Compaction", value: "75% window" },
  { label: "Lazy Tool Threshold", value: "> 25 tools" },
  { label: "Code Mode Batch", value: "20 calls / turn" },
];

export function EvalDashboardSection() {
  const [report, setReport] = React.useState<BenchmarkReport | null>(null);
  const [running, setRunning] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const apiBase = process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api";

  React.useEffect(() => {
    let active = true;
    const token = readBrowserToken();
    if (!token) return;
    fetch(`${apiBase}/api/pro/eval/benchmark`, {
      headers: { authorization: `Bearer ${token}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { report?: BenchmarkReport | null } | null) => {
        if (active && data?.report) setReport(data.report);
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [apiBase]);

  const runEval = async () => {
    setRunning(true);
    setError(null);
    try {
      const token = readBrowserToken();
      const res = await fetch(`${apiBase}/api/pro/eval/benchmark`, {
        method: "POST",
        headers: token ? { authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { report?: BenchmarkReport };
      if (data.report) setReport(data.report);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menjalankan eval");
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="rounded-xl border border-border/70 bg-muted/20 p-3.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
          <Activity className="size-4 text-[var(--brand-viper)]" />
          <span>Live Eval & Efficiency Benchmark</span>
          {report ? (
            <span className={cn(
              "rounded-full px-2 py-0.5 text-[10px] font-semibold",
              report.failed === 0 ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" : "bg-amber-500/10 text-amber-600",
            )}>
              {Math.round(report.passRate * 100)}% ({report.passed}/{report.total}) · {report.totalDurationMs}ms
            </span>
          ) : null}
        </div>
        <button
          type="button"
          disabled={running}
          onClick={() => void runEval()}
          className="inline-flex items-center gap-1 rounded-lg bg-[var(--brand-viper)] px-2.5 py-1 text-[11px] font-medium text-white transition hover:brightness-110 disabled:opacity-60"
        >
          <Play className="size-3" />
          <span>{running ? "Menguji..." : "Jalankan Eval"}</span>
        </button>
      </div>

      {error ? <p className="text-[11px] text-destructive">{error}</p> : null}

      <div className="grid grid-cols-3 gap-1.5">
        {EFFICIENCY_METRICS.map((m) => (
          <div key={m.label} className="rounded-lg border border-border/50 bg-background/60 px-2 py-1.5">
            <p className="text-[10px] text-muted-foreground">{m.label}</p>
            <p className="text-[11px] font-semibold text-foreground">{m.value}</p>
          </div>
        ))}
      </div>

      {report ? (
        <ul className="space-y-1">
          {report.results.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-2 rounded-lg border border-border/50 bg-background/70 px-2.5 py-1.5 text-[11px]">
              <div className="flex items-center gap-1.5 min-w-0">
                {item.passed
                  ? <CheckCircle2 className="size-3.5 shrink-0 text-emerald-500" />
                  : <XCircle className="size-3.5 shrink-0 text-rose-500" />}
                <span className="truncate font-mono text-[10.5px] text-foreground">{item.id}</span>
              </div>
              <span className="shrink-0 tabular-nums text-[10px] text-muted-foreground">{item.durationMs}ms</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[11px] text-muted-foreground">
          Klik &quot;Jalankan Eval&quot; untuk menguji Code Mode, Cache Pruning, Tool Search, Anti-Poisoning, dan Nested Delegation.
        </p>
      )}
    </div>
  );
}
