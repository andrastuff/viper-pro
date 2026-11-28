"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  ExternalLink,
  Code,
  Check,
  FileCode,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface DiagnosticIssue {
  readonly file: string;
  readonly line: number;
  readonly col: number;
  readonly message: string;
  readonly severity: "error" | "warning" | "info";
  readonly code?: string;
  readonly source: "typecheck" | "lint" | "test";
}

export function DiagnosticsPanel({
  onOpenInEditor,
}: {
  readonly onOpenInEditor?: (path: string, line: number) => void;
}) {
  const [target, setTarget] = React.useState<"typecheck" | "lint" | "test">("typecheck");
  const [running, setRunning] = React.useState(false);
  const [issues, setIssues] = React.useState<DiagnosticIssue[]>([]);
  const [summary, setSummary] = React.useState<{ errors: number; warnings: number; durationMs: number } | null>(null);
  const [lastCheckTime, setLastCheckTime] = React.useState<string | null>(null);

  const runDiagnostics = React.useCallback(async (currentTarget: "typecheck" | "lint" | "test") => {
    setRunning(true);
    try {
      const res = await fetch("/api/workspace/diagnostics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target: currentTarget }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        issues: DiagnosticIssue[];
        summary: { errors: number; warnings: number };
        durationMs: number;
      };

      setIssues(data.issues ?? []);
      setSummary({
        errors: data.summary?.errors ?? 0,
        warnings: data.summary?.warnings ?? 0,
        durationMs: data.durationMs ?? 0,
      });
      setLastCheckTime(new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
    } catch (err: unknown) {
      setIssues([]);
      setSummary(null);
    } finally {
      setRunning(false);
    }
  }, []);

  React.useEffect(() => {
    void runDiagnostics(target);
  }, [target, runDiagnostics]);

  const handleJumpToCode = (issue: DiagnosticIssue) => {
    if (onOpenInEditor) {
      onOpenInEditor(issue.file, issue.line);
    } else {
      window.dispatchEvent(
        new CustomEvent("viper:open-editor", {
          detail: { path: issue.file, line: issue.line },
        }),
      );
    }
  };

  return (
    <div className="flex h-full flex-col bg-background text-foreground text-xs">
      {/* Header bar */}
      <div className="flex items-center justify-between border-b border-border/80 bg-muted/30 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <AlertTriangle className="size-4 text-[var(--brand-viper)]" />
          <div>
            <h3 className="font-semibold text-foreground text-xs">Diagnostik & Kualitas Kode</h3>
            <p className="text-[10.5px] text-muted-foreground">Pemeriksaan compiler TypeScript, ESLint, dan test</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void runDiagnostics(target)}
          disabled={running}
          className="flex items-center gap-1.5 rounded-md bg-[var(--brand-viper)] px-2.5 py-1 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50 transition shadow-2xs"
        >
          <RefreshCw className={cn("size-3", running && "animate-spin")} />
          <span>{running ? "Memeriksa..." : "Periksa Sekarang"}</span>
        </button>
      </div>

      {/* Target Tabs */}
      <div className="flex items-center gap-2 border-b border-border/60 bg-muted/15 px-3 py-1.5">
        {(["typecheck", "lint", "test"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTarget(t)}
            disabled={running}
            className={cn(
              "rounded-lg px-2.5 py-1 text-xs font-medium transition",
              target === t
                ? "bg-background text-foreground shadow-2xs ring-1 ring-border"
                : "text-muted-foreground hover:text-foreground hover:bg-muted/50",
            )}
          >
            {t === "typecheck" ? "TypeScript Typecheck" : t === "lint" ? "ESLint" : "Unit Tests"}
          </button>
        ))}

        {summary ? (
          <div className="ml-auto flex items-center gap-2 text-[11px] text-muted-foreground">
            <span>{summary.durationMs}ms</span>
            {lastCheckTime ? <span>· {lastCheckTime}</span> : null}
          </div>
        ) : null}
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 gap-2 p-3 border-b border-border/40">
        <div className="flex items-center gap-2.5 rounded-xl border border-border/70 bg-card p-2.5">
          <div
            className={cn(
              "flex size-7 shrink-0 items-center justify-center rounded-lg",
              (summary?.errors ?? 0) > 0 ? "bg-rose-500/15 text-rose-500" : "bg-emerald-500/15 text-emerald-500",
            )}
          >
            {(summary?.errors ?? 0) > 0 ? <AlertCircle className="size-4" /> : <CheckCircle2 className="size-4" />}
          </div>
          <div>
            <div className="text-sm font-semibold">{summary?.errors ?? 0} Error</div>
            <div className="text-[10.5px] text-muted-foreground">Kesalahan kompilasi</div>
          </div>
        </div>

        <div className="flex items-center gap-2.5 rounded-xl border border-border/70 bg-card p-2.5">
          <div
            className={cn(
              "flex size-7 shrink-0 items-center justify-center rounded-lg",
              (summary?.warnings ?? 0) > 0 ? "bg-amber-500/15 text-amber-500" : "bg-muted text-muted-foreground",
            )}
          >
            <AlertTriangle className="size-4" />
          </div>
          <div>
            <div className="text-sm font-semibold">{summary?.warnings ?? 0} Peringatan</div>
            <div className="text-[10.5px] text-muted-foreground">Peringatan non-blocking</div>
          </div>
        </div>
      </div>

      {/* Issues List or Clean State */}
      <div className="flex-1 overflow-y-auto p-3">
        {running ? (
          <div className="flex h-32 flex-col items-center justify-center gap-2 text-muted-foreground">
            <RefreshCw className="size-5 animate-spin text-[var(--brand-viper)]" />
            <span className="text-xs">Menjalankan verifikasi kode...</span>
          </div>
        ) : issues.length === 0 ? (
          <div className="flex h-40 flex-col items-center justify-center text-center p-4">
            <div className="flex size-10 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-500 mb-2">
              <Check className="size-5" />
            </div>
            <h4 className="text-xs font-semibold text-foreground">Kode Bersih</h4>
            <p className="mt-1 text-[11px] text-muted-foreground max-w-xs">
              Tidak ditemukan masalah pada pemeriksaan {target}. Workspace dalam kondisi prima.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {issues.map((issue, idx) => (
              <div
                key={`${issue.file}-${issue.line}-${issue.col}-${idx}`}
                className="group flex flex-col gap-1.5 rounded-xl border border-border/80 bg-card p-2.5 hover:border-[var(--brand-viper)]/40 transition"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <FileCode className="size-3.5 text-muted-foreground shrink-0" />
                    <span className="font-mono text-xs font-semibold truncate">{issue.file}</span>
                    <span className="rounded bg-muted px-1.5 py-0.2 text-[10px] font-mono text-muted-foreground">
                      {issue.line}:{issue.col}
                    </span>
                    {issue.code ? (
                      <span className="rounded bg-rose-500/10 text-rose-600 px-1.5 py-0.2 text-[10px] font-mono font-medium">
                        {issue.code}
                      </span>
                    ) : null}
                  </div>

                  <button
                    type="button"
                    onClick={() => handleJumpToCode(issue)}
                    title="Buka file ini di Editor"
                    className="flex shrink-0 items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-[10.5px] font-medium text-foreground hover:bg-[var(--brand-viper)] hover:text-white transition"
                  >
                    <ExternalLink className="size-3" />
                    <span>Buka</span>
                  </button>
                </div>

                <p className="font-mono text-[11px] text-foreground/80 leading-relaxed bg-muted/20 p-2 rounded-lg">
                  {issue.message}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
