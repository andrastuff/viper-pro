"use client";

import * as React from "react";
import { Check, ChevronDown, GitBranch, Loader2, Minus, Plus, RotateCcw, Sparkles, X } from "lucide-react";
import { readBrowserToken } from "@/lib/auth/session";
import { GitGraph, type GitCommit } from "./GitGraph";
import { GitToolbar } from "./GitToolbar";
import { RepoList, type RepoOption } from "./RepoPicker";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

interface GitChange {
  readonly path: string;
  readonly status: string;
  readonly staged?: boolean;
  readonly additions: number;
  readonly deletions: number;
}

interface GitState {
  readonly branch: string;
  readonly changes: readonly GitChange[];
  readonly suggestion: string;
  readonly ahead?: number;
  readonly behind?: number;
  readonly hasUpstream?: boolean;
  readonly branches?: readonly string[];
  readonly history?: readonly GitCommit[];
  readonly repos?: readonly RepoOption[];
  readonly repo?: string;
}

const STATUS_STYLE: Readonly<Record<string, string>> = {
  M: "text-amber-500", A: "text-emerald-500", U: "text-emerald-500", D: "text-red-500", R: "text-sky-500", C: "text-sky-500",
};

function useGitChanges(repo: string) {
  const { state } = useChat();
  const [git, setGit] = React.useState<GitState | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const refresh = React.useCallback(async () => {
    try {
      const res = await fetch(`/api/git?repo=${encodeURIComponent(repo)}`, { cache: "no-store" });
      const json = (await res.json()) as GitState & { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Gagal membaca perubahan git");
      setGit(json);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal membaca perubahan git");
    }
  }, [repo]);

  // Re-read after every tool finishes (the agent just changed files) and when the run settles.
  const toolCount = state.messages.reduce((n, m) => n + m.tools.length, 0);
  React.useEffect(() => { void refresh(); }, [refresh, toolCount, state.status]);
  return { git, error, refresh };
}

/** Repo-wide "Changes" section like an IDE source-control view: message box, Commit, and the changed files. */
export function GitChanges() {
  const { locale } = useI18n();
  const isEn = locale === "en";
  const [repo, setRepo] = React.useState("");
  const { git, error, refresh } = useGitChanges(repo);
  const [open, setOpen] = React.useState(true);
  const [message, setMessage] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [generating, setGenerating] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [selectedFile, setSelectedFile] = React.useState<string | null>(null);
  const [diffText, setDiffText] = React.useState<string | null>(null);
  const [diffLoading, setDiffLoading] = React.useState(false);
  const changes = git?.changes ?? [];

  const openDiff = async (file: string) => {
    if (selectedFile === file) { setSelectedFile(null); setDiffText(null); return; }
    setSelectedFile(file);
    setDiffLoading(true);
    setDiffText(null);
    try {
      const res = await fetch(`/api/git?repo=${encodeURIComponent(repo)}&file=${encodeURIComponent(file)}`, { cache: "no-store" });
      const json = (await res.json()) as { diff?: string; error?: string };
      if (!res.ok) throw new Error(json.error ?? "Gagal memuat diff");
      setDiffText(json.diff?.trim() ? json.diff : "(Tidak ada diff teks)");
    } catch (err) {
      setDiffText(err instanceof Error ? err.message : "Gagal memuat diff");
    } finally {
      setDiffLoading(false);
    }
  };

  const runFileAction = async (action: "stage" | "unstage" | "discard", file: string) => {
    if (busy) return;
    if (action === "discard" && !window.confirm(`Batalkan semua perubahan di ${file}?`)) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/git", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, path: file, repo }),
      });
      const json = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) throw new Error(json.error ?? (isEn ? `${action} failed` : `${action} gagal`));
      if (action === "discard" && selectedFile === file) { setSelectedFile(null); setDiffText(null); }
      setNotice(json.message ?? (isEn ? "Done" : "Berhasil"));
      await refresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : (isEn ? "File action failed" : "Aksi file gagal"));
    } finally {
      setBusy(false);
    }
  };

  const commit = async () => {
    if (busy || !message.trim() || changes.length === 0) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/git", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: message.trim(), repo }),
      });
      const json = (await res.json()) as { error?: string; hash?: string; committed?: number };
      if (!res.ok) throw new Error(json.error ?? (isEn ? "Commit failed" : "Commit gagal"));
      setMessage("");
      setNotice(`Commit ${json.hash} (${json.committed} file)`);
      await refresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : (isEn ? "Commit failed" : "Commit gagal"));
    } finally {
      setBusy(false);
    }
  };

  // AI message: send the real diff to the user's selected model; fall back to the file-name suggestion on any failure.
  const generate = async () => {
    if (generating || changes.length === 0) return;
    setGenerating(true);
    setNotice(null);
    try {
      const diffRes = await fetch(`/api/git?repo=${encodeURIComponent(repo)}&diff=1`, { cache: "no-store" });
      const payload = (await diffRes.json()) as { error?: string; diff?: string; files?: string[]; recent?: string[] };
      if (!diffRes.ok || !payload.diff?.trim()) throw new Error(payload.error ?? (isEn ? "Empty diff" : "Diff kosong"));
      const token = readBrowserToken();
      const base = (process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api").replace(/\/$/, "");
      const res = await fetch(`${base}/api/v1/git/commit-message`, {
        method: "POST", cache: "no-store",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ diff: payload.diff, files: payload.files?.slice(0, 200), recent: payload.recent }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; error?: string };
      if (!res.ok || !json.message) throw new Error(json.error ?? `HTTP ${res.status}`);
      setMessage(json.message);
    } catch (err) {
      if (git?.suggestion) setMessage(git.suggestion);
      setNotice(isEn ? `AI unavailable (${err instanceof Error ? err.message : "failed"}), using file name suggestion.` : `AI tidak tersedia (${err instanceof Error ? err.message : "gagal"}), memakai saran dari nama file.`);
    } finally {
      setGenerating(false);
    }
  };

  const ahead = git?.ahead ?? 0;
  const behind = git?.behind ?? 0;
  const runAction = async (action: string, branch?: string) => {
    if (busy) return;
    if (action === "merge" && !window.confirm(isEn ? `Merge ${branch} into ${git?.branch ?? "this branch"}?` : `Merge ${branch} ke ${git?.branch ?? "branch ini"}?`)) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/git", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, branch, repo }),
      });
      const json = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) throw new Error(json.error ?? `${action} gagal`);
      setNotice(json.message ?? (isEn ? "Success" : "Berhasil"));
      await refresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : (isEn ? "Sync failed" : "Sync gagal"));
    } finally {
      setBusy(false);
    }
  };
  const canCommit = !busy && message.trim() !== "" && changes.length > 0;
  return (
    <>
    <RepoList repos={git?.repos ?? []} value={git?.repo ?? repo} onChange={setRepo} onReload={() => void refresh()} />
    <section className="flex min-h-0 shrink-0 flex-col border-b border-border/70 px-4 pb-4 pt-3">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
        className="flex items-center gap-2 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", !open && "-rotate-90")} />
        <span className="text-[14px] font-semibold text-foreground">Changes</span>
        <span className="rounded-full bg-muted px-2 py-0.5 text-[11.5px] font-medium tabular-nums text-muted-foreground">{changes.length}</span>
        {git?.branch ? (
          <span className="ml-auto flex min-w-0 items-center gap-1 rounded-full border border-border/80 px-2 py-0.5 text-[11.5px] text-muted-foreground">
            <GitBranch className="size-3 shrink-0" /><span className="truncate">{git.branch}</span>
          </span>
        ) : null}
      </button>
      {open ? (
        <div className="mt-3 flex min-h-0 flex-col gap-3">
          {changes.length > 0 ? (
            <>
              <div className="relative">
                <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={2} placeholder="Commit message"
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void commit(); } }}
                  className="block w-full resize-none rounded-xl border border-border/80 bg-card py-2.5 pl-3 pr-11 text-[13px] leading-snug text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-sky-500/60 focus-visible:ring-2 focus-visible:ring-sky-500/25" />
                <button type="button" disabled={generating || changes.length === 0} onClick={() => void generate()}
                  title="Generate commit message with AI" aria-label="Generate message" aria-busy={generating}
                  className="absolute right-2 top-2 flex size-7 items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-sky-500 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40">
                  {generating ? <Loader2 className="size-4 animate-spin text-sky-500" /> : <Sparkles className="size-4" />}
                </button>
              </div>
            </>
          ) : null}
          <GitToolbar busy={busy} fileCount={changes.length} canCommit={canCommit} ahead={ahead} behind={behind}
            hasUpstream={git?.hasUpstream ?? false} branch={git?.branch ?? ""} branches={git?.branches ?? []}
            onCommit={() => void commit()} onAction={(a, br) => void runAction(a, br)} />
          {notice ? <p className="whitespace-pre-wrap text-[12px] text-muted-foreground">{notice}</p> : null}
          {error ? <p className="text-[12px] text-red-500">{error}</p> : null}
          <FileList changes={changes} selectedFile={selectedFile} busy={busy}
            onSelect={(f) => void openDiff(f)} onFileAction={(a, f) => void runFileAction(a, f)} />
          {selectedFile ? (
            <DiffPreview file={selectedFile} diff={diffText} loading={diffLoading}
              onClose={() => { setSelectedFile(null); setDiffText(null); }} />
          ) : null}
          <GitGraph commits={git?.history ?? []} branch={git?.branch ?? ""} />
        </div>
      ) : null}
    </section>
    </>
  );
}

function FileList({ changes, selectedFile, busy, onSelect, onFileAction }: {
  readonly changes: readonly GitChange[];
  readonly selectedFile: string | null;
  readonly busy: boolean;
  readonly onSelect: (file: string) => void;
  readonly onFileAction: (action: "stage" | "unstage" | "discard", file: string) => void;
}) {
  const { locale } = useI18n();
  const isEn = locale === "en";
  if (changes.length === 0) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-dashed border-border/80 px-3 py-3 text-[12.5px] text-muted-foreground">
        <Check className="size-4 text-emerald-500" /> {isEn ? "No changes, everything is committed." : "Tidak ada perubahan, semua sudah di-commit."}
      </div>
    );
  }
  return (
    <ul className="max-h-[42vh] divide-y divide-border/50 overflow-y-auto rounded-xl border border-border/80 bg-card">
      {changes.map((c) => {
        const name = c.path.split("/").pop() ?? c.path;
        const dir = c.path.slice(0, c.path.length - name.length).replace(/\/$/, "");
        const active = selectedFile === c.path;
        return (
          <li key={c.path} title={c.path}
            className={cn("group flex items-center gap-1.5 px-3 py-1.5 text-[12.5px] transition-colors hover:bg-foreground/[0.035]", active && "bg-sky-500/10")}>
            <button type="button" onClick={() => onSelect(c.path)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left outline-none">
              {c.staged ? <span className="size-1.5 shrink-0 rounded-full bg-emerald-500" title="Staged" /> : null}
              <span className="min-w-0 flex-1 truncate">
                <span className="text-foreground">{name}</span>
                {dir ? <span className="ml-1.5 text-muted-foreground">{dir}</span> : null}
              </span>
            </button>
            <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
              <button type="button" disabled={busy} onClick={() => onFileAction(c.staged ? "unstage" : "stage", c.path)}
                title={c.staged ? "Unstage file" : "Stage file"} aria-label={c.staged ? `Unstage ${name}` : `Stage ${name}`}
                className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40">
                {c.staged ? <Minus className="size-3.5" /> : <Plus className="size-3.5" />}
              </button>
              <button type="button" disabled={busy} onClick={() => onFileAction("discard", c.path)}
                title="Discard changes" aria-label={`Discard ${name}`}
                className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-red-500 disabled:opacity-40">
                <RotateCcw className="size-3" />
              </button>
            </div>
            {c.additions > 0 ? <span className="tabular-nums text-emerald-500">+{c.additions}</span> : null}
            {c.deletions > 0 ? <span className="tabular-nums text-red-500">−{c.deletions}</span> : null}
            <span className={cn("w-3 text-center font-medium", STATUS_STYLE[c.status] ?? "text-muted-foreground")}>{c.status}</span>
          </li>
        );
      })}
    </ul>
  );
}

function DiffPreview({ file, diff, loading, onClose }: {
  readonly file: string; readonly diff: string | null; readonly loading: boolean; readonly onClose: () => void;
}) {
  const { locale } = useI18n();
  const isEn = locale === "en";
  return (
    <div className="overflow-hidden rounded-xl border border-border/80 bg-card">
      <div className="flex items-center justify-between border-b border-border/60 bg-muted/30 px-3 py-1.5 text-[11.5px]">
        <span className="truncate font-mono font-medium text-foreground" title={file}>{file}</span>
        <button type="button" onClick={onClose} aria-label={isEn ? "Close diff" : "Tutup diff"} className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground">
          <X className="size-3.5" />
        </button>
      </div>
      {loading ? (
        <div className="flex items-center gap-2 p-3 text-[12px] text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" /> {isEn ? "Loading diff..." : "Memuat diff..."}
        </div>
      ) : (
        <pre className="max-h-56 overflow-auto p-2 font-mono text-[11px] leading-relaxed">
          {(diff ?? "").split("\n").map((line, i) => {
            const cls = line.startsWith("+") && !line.startsWith("+++") ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
              : line.startsWith("-") && !line.startsWith("---") ? "bg-red-500/10 text-red-600 dark:text-red-400"
              : line.startsWith("@@") ? "text-sky-500" : "text-muted-foreground";
            return <div key={i} className={cn("whitespace-pre px-1", cls)}>{line || " "}</div>;
          })}
        </pre>
      )}
    </div>
  );
}
