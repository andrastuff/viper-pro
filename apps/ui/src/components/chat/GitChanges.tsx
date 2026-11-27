"use client";

import * as React from "react";
import { Check, ChevronDown, Loader2, Sparkles } from "lucide-react";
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

  return (
    <section className="flex min-h-0 shrink-0 flex-col px-4 pt-3">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
        className="flex items-center gap-1.5 text-left text-[14px] font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", !open && "-rotate-90")} />
        Changes
        <span className="tabular-nums text-muted-foreground">{changes.length}</span>
        {git?.branch ? <span className="ml-auto truncate text-[12px] font-normal text-muted-foreground">{git.branch}</span> : null}
      </button>
      {open ? (
        <div className="mt-2 flex min-h-0 flex-col gap-2">
          <div className="flex items-center gap-1 rounded-lg border border-border/80 bg-card p-1">
            <input value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Message (Enter to commit)"
              onKeyDown={(e) => { if (e.key === "Enter") void commit(); }}
              className="min-w-0 flex-1 bg-transparent px-2 text-[13px] text-foreground outline-none placeholder:text-muted-foreground" />
            <button type="button" disabled={!git?.suggestion} onClick={() => setMessage(git?.suggestion ?? "")}
              className="flex shrink-0 items-center gap-1 rounded-md bg-sky-600 px-2.5 py-1 text-[12.5px] font-medium text-white outline-none transition-colors hover:bg-sky-500 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
              Generate <Sparkles className="size-3.5" />
            </button>
          </div>
          <button type="button" onClick={() => void commit()} disabled={busy || !message.trim() || changes.length === 0}
            className="flex h-9 items-center justify-center gap-2 rounded-lg bg-sky-600 text-[14px] font-medium text-white outline-none transition-colors hover:bg-sky-500 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />} Commit
          </button>
          {notice ? <p className="text-[12px] text-muted-foreground">{notice}</p> : null}
          {error ? <p className="text-[12px] text-red-500">{error}</p> : null}
          <FileList changes={changes} />
        </div>
      ) : null}
    </section>
  );
}

function FileList({ changes }: { readonly changes: readonly GitChange[] }) {
  if (changes.length === 0) return <p className="py-2 text-[12.5px] text-muted-foreground">Tidak ada perubahan.</p>;
  return (
    <ul className="max-h-[42vh] overflow-y-auto rounded-xl border border-border/80 bg-card py-1">
      {changes.map((c) => {
        const name = c.path.split("/").pop() ?? c.path;
        const dir = c.path.slice(0, c.path.length - name.length).replace(/\/$/, "");
        return (
          <li key={c.path} title={c.path} className="flex items-center gap-2 px-3 py-1 text-[12.5px] hover:bg-foreground/[0.035]">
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
