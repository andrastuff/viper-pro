"use client";

import * as React from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCheck,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileCode2,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Undo2,
  X,
  XCircle,
} from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export interface CodeReviewDrawerProps {
  readonly open: boolean;
  readonly filePath: string | null;
  readonly onClose: () => void;
  readonly onActionComplete?: () => void;
}

interface HunkBlock {
  readonly id: string;
  readonly header: string;
  readonly lines: {
    readonly type: "add" | "delete" | "context";
    readonly content: string;
    readonly oldLine?: number;
    readonly newLine?: number;
  }[];
  readonly status: "pending" | "accepted" | "rejected";
}

export function CodeReviewDrawer({
  open,
  filePath,
  onClose,
  onActionComplete,
}: CodeReviewDrawerProps) {
  const { locale } = useI18n();
  const isEn = locale === "en";

  const [loading, setLoading] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [diffText, setDiffText] = React.useState<string>("");
  const [hunks, setHunks] = React.useState<HunkBlock[]>([]);
  const [allStatus, setAllStatus] = React.useState<"pending" | "accepted" | "rejected">("pending");

  const loadDiff = React.useCallback(async () => {
    if (!filePath) return;
    setLoading(true);
    setError(null);
    try {
      let repoParam = "";
      try {
        const saved = localStorage.getItem("viper:active-repo");
        if (saved) repoParam = `&repo=${encodeURIComponent(saved)}`;
      } catch {}
      const res = await fetch(`/api/git?file=${encodeURIComponent(filePath)}${repoParam}`);
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Gagal memuat diff");
        return;
      }
      const rawDiff = data.diff || "";
      setDiffText(rawDiff);
      parseDiffHunks(rawDiff);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error memuat file");
    } finally {
      setLoading(false);
    }
  }, [filePath]);

  React.useEffect(() => {
    if (open && filePath) {
      void loadDiff();
    } else {
      setHunks([]);
      setDiffText("");
      setError(null);
      setAllStatus("pending");
    }
  }, [open, filePath, loadDiff]);

  const parseDiffHunks = (raw: string) => {
    const lines = raw.split("\n");
    const blocks: HunkBlock[] = [];
    let currentHunk: HunkBlock | null = null;
    let oldNum = 0;
    let newNum = 0;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.startsWith("@@")) {
        if (currentHunk) blocks.push(currentHunk);
        const match = line.match(/@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)/);
        if (match) {
          oldNum = parseInt(match[1], 10);
          newNum = parseInt(match[2], 10);
        }
        currentHunk = {
          id: `hunk-${blocks.length}`,
          header: line,
          lines: [],
          status: "pending",
        };
      } else if (currentHunk) {
        if (line.startsWith("+")) {
          currentHunk.lines.push({
            type: "add",
            content: line.slice(1),
            newLine: newNum++,
          });
        } else if (line.startsWith("-")) {
          currentHunk.lines.push({
            type: "delete",
            content: line.slice(1),
            oldLine: oldNum++,
          });
        } else if (line.startsWith(" ") || line === "") {
          currentHunk.lines.push({
            type: "context",
            content: line.startsWith(" ") ? line.slice(1) : line,
            oldLine: oldNum++,
            newLine: newNum++,
          });
        }
      }
    }
    if (currentHunk) blocks.push(currentHunk);
    setHunks(blocks);
  };

  const handleFileAction = async (action: "approve" | "reject") => {
    if (!filePath || busy) return;
    setBusy(true);
    try {
      let repoParam = "";
      try {
        const saved = localStorage.getItem("viper:active-repo");
        if (saved) repoParam = `?repo=${encodeURIComponent(saved)}`;
      } catch {}

      const res = await fetch(`/api/git${repoParam}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, path: filePath }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Gagal memproses aksi");
        return;
      }

      setAllStatus(action === "approve" ? "accepted" : "rejected");
      setHunks((prev) =>
        prev.map((h) => ({ ...h, status: action === "approve" ? "accepted" : "rejected" })),
      );

      // Trigger global refresh for git & planner
      window.dispatchEvent(new CustomEvent("viper:git-updated"));
      if (onActionComplete) onActionComplete();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error network");
    } finally {
      setBusy(false);
    }
  };

  const handleHunkAction = (hunkId: string, action: "accepted" | "rejected") => {
    setHunks((prev) =>
      prev.map((h) => (h.id === hunkId ? { ...h, status: action } : h)),
    );
  };

  if (!open) return null;

  const totalAdditions = hunks.reduce(
    (acc, h) => acc + h.lines.filter((l) => l.type === "add").length,
    0,
  );
  const totalDeletions = hunks.reduce(
    (acc, h) => acc + h.lines.filter((l) => l.type === "delete").length,
    0,
  );

  return (
    <>
      {/* Backdrop */}
      <div
        aria-hidden
        onClick={onClose}
        className="fixed inset-0 z-40 bg-black/40 backdrop-blur-xs transition-opacity"
      />

      {/* Slide-over Drawer */}
      <aside
        aria-label="Code Review Drawer"
        className="fixed inset-y-0 right-0 z-50 flex w-full max-w-2xl flex-col border-l border-border/80 bg-background shadow-2xl animate-in slide-in-from-right duration-200"
      >
        {/* Drawer Header */}
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-border/60 px-4 glass-bar">
          <div className="flex items-center gap-2 min-w-0">
            <span className="flex size-7 items-center justify-center rounded-lg bg-[var(--brand-viper)]/10 text-[var(--brand-viper)]">
              <FileCode2 className="size-4" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-xs font-semibold text-foreground font-mono">
                  {filePath}
                </span>
                <span className="flex items-center gap-1 font-mono text-[11px] font-semibold tabular-nums">
                  {totalAdditions > 0 ? (
                    <span className="text-emerald-500">+{totalAdditions}</span>
                  ) : null}
                  {totalDeletions > 0 ? (
                    <span className="text-rose-500">−{totalDeletions}</span>
                  ) : null}
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground">
                {isEn ? "Diff inspection & Hunk review" : "Pemeriksaan diff & review hunk"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void loadDiff()}
              title={isEn ? "Reload diff" : "Muat ulang diff"}
              className="rounded-lg p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <RefreshCw className={cn("size-4", loading && "animate-spin")} />
            </button>
            <button
              type="button"
              onClick={onClose}
              title={isEn ? "Close drawer" : "Tutup drawer"}
              className="rounded-lg p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          </div>
        </header>

        {/* Floating Action Bar: Accept All / Reject All (Antigravity Style) */}
        <div className="flex shrink-0 items-center justify-between border-b border-border/40 bg-muted/30 px-4 py-2.5">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Sparkles className="size-3.5 text-[var(--brand-viper)]" />
            <span>
              {hunks.length} {isEn ? "hunks found" : "potongan diff ditemukan"}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleFileAction("reject")}
              disabled={busy || loading}
              className="inline-flex items-center gap-1 rounded-lg border border-border/80 bg-background px-3 py-1.5 text-xs font-medium text-rose-600 transition hover:bg-rose-500/10 active:scale-95 disabled:opacity-50 dark:text-rose-400"
            >
              <XCircle className="size-3.5" />
              <span>{isEn ? "Reject (Revert)" : "Reject (Kembalikan)"}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleFileAction("approve")}
              disabled={busy || loading}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white shadow-xs transition hover:bg-emerald-500 active:scale-95 disabled:opacity-50"
            >
              <CheckCheck className="size-3.5" />
              <span>{isEn ? "Approve (Accept All)" : "Approve (Terima Semua)"}</span>
            </button>
          </div>
        </div>

        {/* Error Alert */}
        {error ? (
          <div className="m-3 rounded-lg border border-destructive/30 bg-destructive/10 p-2.5 text-xs text-destructive">
            {error}
          </div>
        ) : null}

        {/* Main Diff Content */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {loading ? (
            <div className="flex h-48 items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              <span>{isEn ? "Analyzing differences..." : "Menganalisis perbedaan kode..."}</span>
            </div>
          ) : hunks.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
              {diffText.trim() ? (
                <pre className="max-h-96 overflow-auto text-left font-mono text-xs">
                  {diffText}
                </pre>
              ) : (
                isEn ? "No uncommitted modifications in this file." : "Tidak ada modifikasi yang belum di-commit pada file ini."
              )}
            </div>
          ) : (
            hunks.map((hunk, hIdx) => {
              const isAccepted = hunk.status === "accepted";
              const isRejected = hunk.status === "rejected";
              return (
                <div
                  key={hunk.id}
                  className={cn(
                    "overflow-hidden rounded-xl border transition-all",
                    isAccepted
                      ? "border-emerald-500/50 bg-emerald-500/[0.02]"
                      : isRejected
                        ? "border-rose-500/50 opacity-60 bg-rose-500/[0.02]"
                        : "border-border/70 bg-card/60 shadow-2xs",
                  )}
                >
                  {/* Hunk Header with Accept / Reject Controls */}
                  <div className="flex items-center justify-between border-b border-border/50 bg-muted/40 px-3 py-1.5 text-xs font-mono">
                    <span className="truncate text-[11px] text-muted-foreground">
                      {hunk.header}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleHunkAction(hunk.id, "accepted")}
                        className={cn(
                          "inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] transition font-sans font-medium",
                          isAccepted
                            ? "bg-emerald-500 text-white"
                            : "text-muted-foreground hover:bg-emerald-500/10 hover:text-emerald-600 dark:hover:text-emerald-400",
                        )}
                      >
                        <Check className="size-3" />
                        <span>Accept</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleHunkAction(hunk.id, "rejected")}
                        className={cn(
                          "inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] transition font-sans font-medium",
                          isRejected
                            ? "bg-rose-500 text-white"
                            : "text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400",
                        )}
                      >
                        <X className="size-3" />
                        <span>Reject</span>
                      </button>
                    </div>
                  </div>

                  {/* Lines List */}
                  <div className="overflow-x-auto font-mono text-[11.5px] leading-5">
                    {hunk.lines.map((l, lIdx) => {
                      const isAdd = l.type === "add";
                      const isDel = l.type === "delete";
                      return (
                        <div
                          key={lIdx}
                          className={cn(
                            "flex items-baseline px-2 py-0.5 hover:bg-muted/20",
                            isAdd && "bg-emerald-500/10 text-emerald-950 dark:text-emerald-200",
                            isDel && "bg-rose-500/10 text-rose-950 dark:text-rose-200 line-through decoration-rose-500/60",
                            !isAdd && !isDel && "text-foreground/75",
                          )}
                        >
                          <span className="w-8 shrink-0 select-none text-right text-[10.5px] tabular-nums text-muted-foreground/60 font-mono">
                            {l.oldLine ?? ""}
                          </span>
                          <span className="w-8 shrink-0 select-none text-right text-[10.5px] tabular-nums text-muted-foreground/60 font-mono">
                            {l.newLine ?? ""}
                          </span>
                          <span className="w-5 shrink-0 select-none text-center font-bold">
                            {isAdd ? "+" : isDel ? "−" : " "}
                          </span>
                          <span className="flex-1 whitespace-pre pr-2">{l.content}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>
    </>
  );
}
