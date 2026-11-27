"use client";

import * as React from "react";
import { Check, ChevronDown, GitBranch, Loader2, Sparkles } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { cn } from "@/lib/utils";

interface GitChange {
  readonly path: string;
  readonly status: string;
  readonly additions: number;
  readonly deletions: number;
}

interface GitState {
  readonly branch: string;
  readonly changes: readonly GitChange[];
  readonly suggestion: string;
}

const STATUS_STYLE: Readonly<Record<string, string>> = {
  M: "text-amber-500", A: "text-emerald-500", U: "text-emerald-500", D: "text-red-500", R: "text-sky-500", C: "text-sky-500",
};

function useGitChanges() {
  const { state } = useChat();
  const [git, setGit] = React.useState<GitState | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const refresh = React.useCallback(async () => {
    try {
      const res = await fetch("/api/git", { cache: "no-store" });
      const json = (await res.json()) as GitState & { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Gagal membaca perubahan git");
      setGit(json);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal membaca perubahan git");
    }
  }, []);

  // Re-read after every tool finishes (the agent just changed files) and when the run settles.
  const toolCount = state.messages.reduce((n, m) => n + m.tools.length, 0);
  React.useEffect(() => { void refresh(); }, [refresh, toolCount, state.status]);
  return { git, error, refresh };
}

/** Repo-wide "Changes" section like an IDE source-control view: message box, Commit, and the changed files. */
export function GitChanges() {
  const { git, error, refresh } = useGitChanges();
  const [open, setOpen] = React.useState(true);
  const [message, setMessage] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);
  const changes = git?.changes ?? [];

  const commit = async () => {
    if (busy || !message.trim() || changes.length === 0) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/git", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: message.trim() }),
      });
      const json = (await res.json()) as { error?: string; hash?: string; committed?: number };
      if (!res.ok) throw new Error(json.error ?? "Commit gagal");
      setMessage("");
      setNotice(`Commit ${json.hash} (${json.committed} file)`);
      await refresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Commit gagal");
    } finally {
      setBusy(false);
    }
  };

  const canCommit = !busy && message.trim() !== "" && changes.length > 0;
  return (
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
                <button type="button" disabled={!git?.suggestion} onClick={() => setMessage(git?.suggestion ?? "")}
                  title="Generate message" aria-label="Generate message"
                  className="absolute right-2 top-2 flex size-7 items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-sky-500 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40">
                  <Sparkles className="size-4" />
                </button>
              </div>
              <button type="button" onClick={() => void commit()} disabled={!canCommit}
                className="flex h-9 items-center justify-center gap-2 rounded-xl bg-sky-600 text-[13.5px] font-medium text-white shadow-xs outline-none transition-colors hover:bg-sky-500 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none">
                {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
                Commit {changes.length} {changes.length === 1 ? "file" : "files"}
              </button>
            </>
          ) : null}
          {notice ? <p className="text-[12px] text-muted-foreground">{notice}</p> : null}
          {error ? <p className="text-[12px] text-red-500">{error}</p> : null}
          <FileList changes={changes} />
        </div>
      ) : null}
    </section>
  );
}

function FileList({ changes }: { readonly changes: readonly GitChange[] }) {
  if (changes.length === 0) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-dashed border-border/80 px-3 py-3 text-[12.5px] text-muted-foreground">
        <Check className="size-4 text-emerald-500" /> Tidak ada perubahan, semua sudah di-commit.
      </div>
    );
  }
  return (
    <ul className="max-h-[42vh] divide-y divide-border/50 overflow-y-auto rounded-xl border border-border/80 bg-card">
      {changes.map((c) => {
        const name = c.path.split("/").pop() ?? c.path;
        const dir = c.path.slice(0, c.path.length - name.length).replace(/\/$/, "");
        return (
          <li key={c.path} title={c.path} className="flex items-center gap-2 px-3 py-1.5 text-[12.5px] hover:bg-foreground/[0.035]">
            <span className="min-w-0 flex-1 truncate">
              <span className="text-foreground">{name}</span>
              {dir ? <span className="ml-1.5 text-muted-foreground">{dir}</span> : null}
            </span>
            {c.additions > 0 ? <span className="tabular-nums text-emerald-500">+{c.additions}</span> : null}
            {c.deletions > 0 ? <span className="tabular-nums text-red-500">−{c.deletions}</span> : null}
            <span className={cn("w-3 text-center font-medium", STATUS_STYLE[c.status] ?? "text-muted-foreground")}>{c.status}</span>
          </li>
        );
      })}
    </ul>
  );
}
