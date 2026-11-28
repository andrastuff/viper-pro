"use client";

import * as React from "react";
import {
  RotateCw,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  ExternalLink,
  FileCode,
  ShieldCheck,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";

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
    } catch {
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

  const { locale } = useI18n();
  const isEn = locale === "en";
  const targetLabel = target === "typecheck" ? "TypeScript" : target === "lint" ? "ESLint" : (isEn ? "Tests" : "Unit Tests");
  const errorsCount = summary?.errors ?? 0;
  const warningsCount = summary?.warnings ?? 0;

  return (
    <div className="flex h-full flex-col bg-background text-foreground text-xs">
      {/* Compact IDE Problems Toolbar */}
      <div className="flex items-center justify-between border-b border-border/80 bg-muted/20 px-3 py-2">
        <div className="flex items-center gap-1.5">
          {(["typecheck", "lint", "test"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTarget(t)}
              disabled={running}
              className={cn(
                "rounded-md px-2.5 py-1 text-xs font-medium transition",
                target === t
                  ? "bg-background text-foreground shadow-2xs ring-1 ring-border"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted/60",
              )}
            >
              {t === "typecheck" ? "TypeScript" : t === "lint" ? "ESLint" : "Tests"}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {summary ? (
            <div className="flex items-center gap-2 text-[11px]">
              <span
                className={cn(
                  "flex items-center gap-1 font-medium",
                  errorsCount > 0 ? "text-rose-500" : "text-emerald-600 dark:text-emerald-400",
                )}
              >
                <span className={cn("size-1.5 rounded-full", errorsCount > 0 ? "bg-rose-500" : "bg-emerald-500")} />
                {errorsCount} Error
              </span>
              {warningsCount > 0 ? (
                <span className="flex items-center gap-1 text-amber-500 font-medium">
                  <span className="size-1.5 rounded-full bg-amber-500" />
                  {warningsCount} {isEn ? (warningsCount === 1 ? "Warning" : "Warnings") : "Peringatan"}
                </span>
              ) : null}
              <span className="text-muted-foreground/60">·</span>
              <span className="text-muted-foreground/70 font-mono text-[10.5px]">{summary.durationMs}ms</span>
            </div>
          ) : null}

          <button
            type="button"
            onClick={() => void runDiagnostics(target)}
            disabled={running}
            title="Periksa ulang"
            className="rounded-md border border-border/70 p-1 text-muted-foreground hover:bg-muted hover:text-foreground transition disabled:opacity-40"
          >
            <RotateCw className={cn("size-3.5", running && "animate-spin")} />
          </button>
        </div>
      </div>

      {/* Main Problems View */}
      <div className="flex-1 overflow-y-auto">
        {running ? (
          <div className="flex h-40 flex-col items-center justify-center gap-2 text-muted-foreground">
            <RotateCw className="size-4 animate-spin text-[var(--brand-viper)]" />
            <span className="text-xs">{isEn ? `Checking ${targetLabel}...` : `Memeriksa ${targetLabel}...`}</span>
          </div>
        ) : issues.length === 0 ? (
          <div className="flex h-56 flex-col items-center justify-center p-6 text-center">
            <div className="flex size-9 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 mb-2.5">
              <ShieldCheck className="size-5" />
            </div>
            <div className="text-xs font-semibold text-foreground">
              {isEn ? `No issues detected in ${targetLabel}` : `Tidak ada masalah pada ${targetLabel}`}
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground max-w-xs leading-relaxed">
              {isEn
                ? "All compiler and linter rules passed. Workspace is clean."
                : "Semua pemeriksaan compiler dan aturan kode telah lolos. Workspace dalam kondisi bersih."}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-border/40">
            {issues.map((issue, idx) => (
              <div
                key={`${issue.file}-${issue.line}-${issue.col}-${idx}`}
                className="group flex items-start justify-between gap-3 px-3 py-2.5 hover:bg-muted/40 transition"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={cn(
                        "inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.2 font-mono text-[10px] font-semibold",
                        issue.severity === "error"
                          ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 ring-1 ring-rose-500/20"
                          : "bg-amber-500/10 text-amber-600 dark:text-amber-400 ring-1 ring-amber-500/20",
                      )}
                    >
                      {issue.severity === "error" ? "Error" : "Warn"}
                    </span>

                    {issue.code ? (
                      <span className="rounded bg-muted px-1.5 py-0.2 font-mono text-[10px] text-muted-foreground">
                        {issue.code}
                      </span>
                    ) : null}

                    <div className="flex items-center gap-1 text-[11px] font-mono text-muted-foreground min-w-0">
                      <FileCode className="size-3 shrink-0" />
                      <span className="truncate text-foreground font-medium">{issue.file}</span>
                      <span className="shrink-0 text-muted-foreground/80">:{issue.line}:{issue.col}</span>
                    </div>
                  </div>

                  <p className="text-[11.5px] font-mono text-foreground/90 leading-relaxed pl-1">
                    {issue.message}
                  </p>
                </div>

                  <button
                    type="button"
                    onClick={() => handleJumpToCode(issue)}
                    title="Buka file ini di Editor"
                    className="shrink-0 flex items-center gap-1 rounded-md border border-border/80 bg-background px-2 py-1 text-[11px] font-medium text-foreground hover:bg-[var(--brand-viper)] hover:text-white hover:border-[var(--brand-viper)] transition opacity-80 group-hover:opacity-100 shadow-2xs"
                  >
                    <ExternalLink className="size-3" />
                    <span>{isEn ? "Open" : "Buka"}</span>
                  </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Footer bar */}
      <div className="flex items-center justify-between border-t border-border/60 bg-muted/20 px-3 py-1 text-[10.5px] text-muted-foreground">
        <span>{isEn ? `${issues.length} issue(s) detected` : `${issues.length} masalah terdeteksi`}</span>
        {lastCheckTime ? <span>{isEn ? `Last checked at ${lastCheckTime}` : `Terakhir diperiksa pukul ${lastCheckTime}`}</span> : null}
      </div>
    </div>
  );
}
