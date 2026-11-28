"use client";

import * as React from "react";
import { ArrowUp, Check, ChevronDown, Folder, FolderGit2, FolderPlus, GitBranch, X } from "lucide-react";
import { cn } from "@/lib/utils";

export interface RepoOption {
  readonly path: string;
  readonly name: string;
  readonly branch: string;
  readonly changes: number;
  readonly ahead: number;
  readonly behind: number;
  readonly custom?: boolean;
}

interface BrowseResult {
  readonly path: string;
  readonly parent: string | null;
  readonly isRepo: boolean;
  readonly entries: readonly { readonly name: string; readonly path: string; readonly isRepo: boolean }[];
}

async function postJson(body: unknown): Promise<{ error?: string }> {
  const res = await fetch("/api/git", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return (await res.json()) as { error?: string };
}

function RepoRow({ repo, active, onSelect, onRemove }: {
  readonly repo: RepoOption; readonly active: boolean; readonly onSelect: () => void; readonly onRemove: () => void;
}) {
  return (
    <li className="group relative">
      <button type="button" onClick={onSelect} aria-current={active} title={repo.path || "workspace root"}
        className={cn("flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
          active ? "bg-sky-500/15 text-foreground" : "hover:bg-foreground/[0.05]")}>
        <FolderGit2 className={cn("size-4 shrink-0", active ? "text-sky-500" : "text-muted-foreground")} />
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{repo.name}</span>
        <span className="flex max-w-[8rem] shrink-0 items-center gap-1 text-[11.5px] text-muted-foreground">
          <GitBranch className="size-3 shrink-0" /><span className="truncate">{repo.branch || "—"}</span>
          {repo.ahead > 0 ? <span className="tabular-nums">↑{repo.ahead}</span> : null}
          {repo.behind > 0 ? <span className="tabular-nums">↓{repo.behind}</span> : null}
        </span>
        {repo.changes > 0 ? <span className="shrink-0 rounded-full bg-sky-500 px-1.5 text-[11px] font-medium tabular-nums text-white">{repo.changes}</span> : null}
      </button>
      {repo.custom ? (
        <button type="button" onClick={onRemove} title="Hapus dari daftar" aria-label={`Hapus ${repo.name}`}
          className="absolute -right-1 -top-1 hidden size-4 items-center justify-center rounded-full bg-muted text-muted-foreground shadow-sm hover:bg-red-500 hover:text-white group-hover:flex">
          <X className="size-3" />
        </button>
      ) : null}
    </li>
  );
}

function useBrowse(dir: string) {
  const [data, setData] = React.useState<BrowseResult | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    let alive = true;
    void fetch(`/api/git?browse=${encodeURIComponent(dir)}`, { cache: "no-store" })
      .then(async (r) => ({ ok: r.ok, json: (await r.json()) as BrowseResult & { error?: string } }))
      .then(({ ok, json }) => {
        if (!alive) return;
        if (!ok) setError(json.error ?? "Gagal membuka folder");
        else { setData(json); setError(null); }
      })
      .catch(() => { if (alive) setError("Gagal membuka folder"); });
    return () => { alive = false; };
  }, [dir]);
  return { data, error, setError };
}

const ADD_BTN = "flex h-6 shrink-0 items-center gap-1 rounded-md bg-sky-500 px-2 text-[11.5px] font-medium text-white hover:bg-sky-600";

/** Inline folder browser: navigate folders on the host and add a git repository to the list. */
function FolderBrowser({ onAdded, onClose }: { readonly onAdded: (path: string) => void; readonly onClose: () => void }) {
  const [dir, setDir] = React.useState("");
  const { data, error, setError } = useBrowse(dir);
  const add = async (target: string) => {
    const res = await postJson({ action: "add-repo", path: target });
    if (res.error) setError(res.error); else onAdded(target);
  };
  return (
    <div className="mt-2 rounded-xl border border-sky-500/30 bg-card p-2">
      <div className="flex items-center gap-1.5 pb-1.5">
        <button type="button" disabled={!data?.parent} onClick={() => data?.parent && setDir(data.parent)} title="Folder induk" aria-label="Folder induk"
          className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent disabled:opacity-30"><ArrowUp className="size-3.5" /></button>
        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground" title={data?.path}>{data?.path ?? "…"}</span>
        {data?.isRepo ? <button type="button" onClick={() => void add(data.path)} className={ADD_BTN}><Check className="size-3" />Tambah</button> : null}
        <button type="button" onClick={onClose} title="Tutup" aria-label="Tutup" className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent"><X className="size-3.5" /></button>
      </div>
      <ul className="max-h-48 overflow-y-auto">
        {(data?.entries ?? []).map((e) => (
          <li key={e.path} className="flex items-center gap-1">
            <button type="button" onClick={() => setDir(e.path)} className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12.5px] hover:bg-foreground/[0.05]">
              {e.isRepo ? <FolderGit2 className="size-4 shrink-0 text-sky-500" /> : <Folder className="size-4 shrink-0 text-muted-foreground" />}
              <span className="truncate">{e.name}</span>
            </button>
            {e.isRepo ? <button type="button" onClick={() => void add(e.path)} title="Tambah repository ini" aria-label={`Tambah ${e.name}`} className={ADD_BTN}>Tambah</button> : null}
          </li>
        ))}
        {data && data.entries.length === 0 ? <li className="px-1.5 py-1 text-[12px] text-muted-foreground">Tidak ada subfolder</li> : null}
      </ul>
      {error ? <p className="px-1 pt-1 text-[11.5px] text-red-500">{error}</p> : null}
    </div>
  );
}

/** VS Code-style "Repositories" section: every repo with branch and change count; click to switch, + to add a folder. */
export function RepoList({ repos, value, onChange, onReload }: {
  readonly repos: readonly RepoOption[]; readonly value: string; readonly onChange: (path: string) => void; readonly onReload: () => void;
}) {
  const [open, setOpen] = React.useState(true);
  const [browsing, setBrowsing] = React.useState(false);
  const remove = (path: string) => {
    void postJson({ action: "remove-repo", path }).then(() => { if (path === value) onChange(""); onReload(); });
  };
  return (
    <section className="shrink-0 border-b border-border/70 px-4 py-3">
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", !open && "-rotate-90")} />
          <span className="text-[14px] font-semibold text-foreground">Repositories</span>
          <span className="rounded-full bg-muted px-2 py-0.5 text-[11.5px] font-medium tabular-nums text-muted-foreground">{repos.length}</span>
        </button>
        <button type="button" onClick={() => { setOpen(true); setBrowsing((v) => !v); }} title="Tambah repository dari folder" aria-label="Tambah repository"
          className="flex size-7 shrink-0 items-center justify-center rounded-lg text-sky-600 outline-none transition-colors hover:bg-sky-500/15 focus-visible:ring-2 focus-visible:ring-ring dark:text-sky-300"><FolderPlus className="size-4" /></button>
      </div>
      {open ? (
        <>
          <ul className="mt-2 max-h-56 overflow-y-auto">
            {repos.map((r) => <RepoRow key={r.path || "."} repo={r} active={r.path === value} onSelect={() => onChange(r.path)} onRemove={() => remove(r.path)} />)}
          </ul>
          {browsing ? <FolderBrowser onAdded={(p) => { setBrowsing(false); onChange(p); onReload(); }} onClose={() => setBrowsing(false)} /> : null}
        </>
      ) : null}
    </section>
  );
}
