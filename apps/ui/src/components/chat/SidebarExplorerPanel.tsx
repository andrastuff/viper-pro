"use client";

import * as React from "react";
import {
  ChevronRight,
  ChevronsDownUp,
  File,
  FileCode2,
  FileImage,
  FileJson,
  FileText,
  Folder,
  FolderKanban,
  FolderOpen,
  Loader2,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { PROJECTS_HOME, setOpenProject } from "@/lib/projects";
import { cn } from "@/lib/utils";
import { IconButton } from "./Sidebar";

interface WorkspaceEntry {
  readonly name: string;
  readonly path: string;
  readonly isDirectory: boolean;
}

type GitStatusMap = Record<string, string>;

function sortEntries(items: readonly WorkspaceEntry[]): WorkspaceEntry[] {
  return [...items].sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

function fileIcon(name: string) {
  const lower = name.toLowerCase();
  if (lower.endsWith(".json") || lower.endsWith(".yaml") || lower.endsWith(".yml") || lower.endsWith(".toml")) {
    return <FileJson className="size-3.5 shrink-0 text-amber-500" />;
  }
  if (lower.endsWith(".ts") || lower.endsWith(".tsx")) {
    return <FileCode2 className="size-3.5 shrink-0 text-sky-500" />;
  }
  if (lower.endsWith(".js") || lower.endsWith(".jsx") || lower.endsWith(".mjs")) {
    return <FileCode2 className="size-3.5 shrink-0 text-yellow-500" />;
  }
  if (lower.endsWith(".py")) {
    return <FileCode2 className="size-3.5 shrink-0 text-emerald-500" />;
  }
  if (lower.endsWith(".css") || lower.endsWith(".scss")) {
    return <FileCode2 className="size-3.5 shrink-0 text-pink-500" />;
  }
  if (lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".svg") || lower.endsWith(".webp")) {
    return <FileImage className="size-3.5 shrink-0 text-violet-500" />;
  }
  if (lower.endsWith(".md") || lower.endsWith(".txt")) {
    return <FileText className="size-3.5 shrink-0 text-slate-400" />;
  }
  return <File className="size-3.5 shrink-0 text-muted-foreground/80" />;
}

function gitBadge(status: string | undefined) {
  if (!status) return null;
  const code = status.trim().slice(0, 1).toUpperCase();
  if (code === "M") return <span className="ml-auto shrink-0 text-[10px] font-semibold text-amber-500">M</span>;
  if (code === "U" || code === "?") return <span className="ml-auto shrink-0 text-[10px] font-semibold text-emerald-500">U</span>;
  if (code === "A") return <span className="ml-auto shrink-0 text-[10px] font-semibold text-emerald-500">A</span>;
  if (code === "D") return <span className="ml-auto shrink-0 text-[10px] font-semibold text-rose-500">D</span>;
  return null;
}

export function SidebarExplorerPanel({ enabled }: { readonly enabled: boolean }) {
  const { locale } = useI18n();
  const isEn = locale === "en";
  const [childrenMap, setChildrenMap] = React.useState<Record<string, WorkspaceEntry[]>>({});
  const [expanded, setExpanded] = React.useState<Record<string, boolean>>({});
  const [loadingMap, setLoadingMap] = React.useState<Record<string, boolean>>({});
  const [selectedPath, setSelectedPath] = React.useState<string | null>(null);
  const [filter, setFilter] = React.useState("");
  const [gitStatus, setGitStatus] = React.useState<GitStatusMap>({});
  const [error, setError] = React.useState<string | null>(null);

  const loadGitStatus = React.useCallback(() => {
    fetch("/api/git", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { changes?: Array<{ file?: string; path?: string; status?: string }> } | null) => {
        if (!Array.isArray(data?.changes)) return;
        const map: GitStatusMap = {};
        for (const c of data.changes) {
          const p = c.file ?? c.path;
          if (p && c.status) map[p] = c.status;
        }
        setGitStatus(map);
      })
      .catch(() => {});
  }, []);

  const loadDir = React.useCallback(async (dirPath: string) => {
    setLoadingMap((prev) => ({ ...prev, [dirPath]: true }));
    setError(null);
    try {
      const res = await fetch(`/api/workspace/files?path=${encodeURIComponent(dirPath)}`, { cache: "no-store" });
      const data = (await res.json()) as { ok?: boolean; items?: WorkspaceEntry[]; error?: string };
      if (!res.ok || !data.ok || !Array.isArray(data.items)) {
        throw new Error(data.error ?? (isEn ? "Failed to load folder" : "Gagal memuat folder"));
      }
      setChildrenMap((prev) => ({ ...prev, [dirPath]: sortEntries(data.items!) }));
    } catch (err) {
      setError(err instanceof Error ? err.message : (isEn ? "Failed to load workspace" : "Gagal memuat workspace"));
    } finally {
      setLoadingMap((prev) => ({ ...prev, [dirPath]: false }));
    }
  }, [isEn]);

  React.useEffect(() => {
    if (enabled && !childrenMap[""]) {
      void loadDir("");
      loadGitStatus();
    }
  }, [enabled, childrenMap, loadDir, loadGitStatus]);

  const toggleDir = (dirPath: string) => {
    const next = !expanded[dirPath];
    setExpanded((prev) => ({ ...prev, [dirPath]: next }));
    if (next && !childrenMap[dirPath]) {
      void loadDir(dirPath);
    }
  };

  const collapseAll = () => setExpanded({});

  const refreshAll = () => {
    setChildrenMap({});
    void loadDir("");
    loadGitStatus();
  };

  const openFile = (filePath: string) => {
    setSelectedPath(filePath);
    window.dispatchEvent(new CustomEvent("viper:open-editor", { detail: { path: filePath } }));
  };

  const rootItems = childrenMap[""] ?? [];
  const rootLoading = Boolean(loadingMap[""]);
  const needle = filter.trim().toLowerCase();

  return (
    <>
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-border/60 px-3">
        <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          {isEn ? "Explorer" : "Penjelajah"}
        </span>
        <div className="flex items-center gap-0.5">
          <IconButton label={isEn ? "Projects" : "Proyek"} onClick={() => setOpenProject(PROJECTS_HOME)}>
            <FolderKanban />
          </IconButton>
          <IconButton label={isEn ? "Refresh" : "Segarkan"} onClick={refreshAll}>
            <RefreshCw className={cn(rootLoading && "animate-spin")} />
          </IconButton>
          <IconButton label={isEn ? "Collapse All" : "Tutup Semua"} onClick={collapseAll}>
            <ChevronsDownUp />
          </IconButton>
        </div>
      </div>
      <div className="border-b border-border/40 px-2.5 py-2">
        <div className="flex items-center gap-1.5 rounded-lg border border-border/60 bg-background/60 px-2 py-1 focus-within:border-[var(--brand-viper)]/60 focus-within:ring-2 focus-within:ring-[var(--brand-viper)]/15">
          <Search aria-hidden className="size-3 shrink-0 text-muted-foreground" />
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={isEn ? "Filter files..." : "Filter file..."}
            aria-label={isEn ? "Filter files" : "Filter file"}
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-[12px] text-foreground placeholder:text-muted-foreground/70 focus:outline-none"
          />
          {filter ? (
            <button
              type="button"
              onClick={() => setFilter("")}
              aria-label={isEn ? "Clear filter" : "Hapus filter"}
              className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          ) : null}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto py-1.5">
        {error ? (
          <p className="px-3 py-3 text-xs text-destructive">{error}</p>
        ) : rootLoading && rootItems.length === 0 ? (
          <div className="flex items-center gap-2 px-3 py-4 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" />
            <span>{isEn ? "Loading workspace..." : "Memuat workspace..."}</span>
          </div>
        ) : rootItems.length === 0 ? (
          <p className="px-3 py-4 text-center text-xs text-muted-foreground">
            {isEn ? "Workspace is empty." : "Workspace kosong."}
          </p>
        ) : (
          <TreeNodes
            items={rootItems}
            depth={0}
            needle={needle}
            expanded={expanded}
            childrenMap={childrenMap}
            loadingMap={loadingMap}
            selectedPath={selectedPath}
            gitStatus={gitStatus}
            onToggleDir={toggleDir}
            onOpenFile={openFile}
          />
        )}
      </div>
    </>
  );
}

function hasMatchingDescendant(
  dirPath: string,
  needle: string,
  childrenMap: Record<string, WorkspaceEntry[]>,
): boolean {
  const children = childrenMap[dirPath];
  if (!children) return false;
  return children.some(
    (c) => c.name.toLowerCase().includes(needle) || (c.isDirectory && hasMatchingDescendant(c.path, needle, childrenMap)),
  );
}

function hasDirtyDescendant(dirPath: string, gitStatus: GitStatusMap): boolean {
  const prefix = `${dirPath}/`;
  return Object.keys(gitStatus).some((p) => p.startsWith(prefix));
}

function TreeNodes({
  items,
  depth,
  needle,
  expanded,
  childrenMap,
  loadingMap,
  selectedPath,
  gitStatus,
  onToggleDir,
  onOpenFile,
}: {
  readonly items: readonly WorkspaceEntry[];
  readonly depth: number;
  readonly needle: string;
  readonly expanded: Record<string, boolean>;
  readonly childrenMap: Record<string, WorkspaceEntry[]>;
  readonly loadingMap: Record<string, boolean>;
  readonly selectedPath: string | null;
  readonly gitStatus: GitStatusMap;
  readonly onToggleDir: (path: string) => void;
  readonly onOpenFile: (path: string) => void;
}) {
  const visible = needle
    ? items.filter(
        (item) =>
          item.name.toLowerCase().includes(needle) ||
          (item.isDirectory && hasMatchingDescendant(item.path, needle, childrenMap)),
      )
    : items;

  return (
    <ul className="flex flex-col gap-px">
      {visible.map((item) => {
        const isOpen = Boolean(expanded[item.path]);
        const isLoading = Boolean(loadingMap[item.path]);
        const isSelected = selectedPath === item.path;
        const children = childrenMap[item.path] ?? [];
        const status = item.isDirectory ? undefined : gitStatus[item.path];
        const dirtyDir = item.isDirectory && hasDirtyDescendant(item.path, gitStatus);

        return (
          <li key={item.path}>
            <div className="px-1.5">
              <button
                type="button"
                onClick={() => (item.isDirectory ? onToggleDir(item.path) : onOpenFile(item.path))}
                style={{ paddingLeft: `${6 + depth * 14}px` }}
                title={item.path}
                className={cn(
                  "group flex w-full items-center gap-1.5 rounded-lg py-1 pr-2 text-left text-[12.5px] transition-colors",
                  isSelected
                    ? "bg-[var(--brand-viper)]/12 font-medium text-foreground"
                    : item.isDirectory
                      ? "font-medium text-foreground/85 hover:bg-accent/70 hover:text-foreground"
                      : "text-muted-foreground hover:bg-accent/70 hover:text-foreground",
                )}
              >
                {item.isDirectory ? (
                  <>
                    {isLoading ? (
                      <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
                    ) : (
                      <ChevronRight
                        className={cn(
                          "size-3.5 shrink-0 text-muted-foreground/70 transition-transform duration-150",
                          isOpen && "rotate-90 text-foreground/80",
                        )}
                      />
                    )}
                    {isOpen ? (
                      <FolderOpen className="size-3.5 shrink-0 text-[var(--brand-viper)]" />
                    ) : (
                      <Folder className="size-3.5 shrink-0 text-[var(--brand-viper)]/85" />
                    )}
                  </>
                ) : (
                  <>
                    <span className="w-3.5 shrink-0" />
                    {fileIcon(item.name)}
                  </>
                )}
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate",
                    status === "M" && "text-amber-600 dark:text-amber-400",
                    (status === "U" || status === "A") && "text-emerald-600 dark:text-emerald-400",
                  )}
                >
                  {item.name}
                </span>
                {dirtyDir ? (
                  <span aria-hidden className="ml-auto size-1.5 shrink-0 rounded-full bg-amber-500/80" />
                ) : (
                  gitBadge(status)
                )}
              </button>
            </div>
            {item.isDirectory && isOpen && children.length > 0 ? (
              <div className="relative">
                <span
                  aria-hidden
                  style={{ left: `${19 + depth * 14}px` }}
                  className="pointer-events-none absolute inset-y-0 w-px bg-border/50"
                />
                <TreeNodes
                  items={children}
                  depth={depth + 1}
                  needle={needle}
                  expanded={expanded}
                  childrenMap={childrenMap}
                  loadingMap={loadingMap}
                  selectedPath={selectedPath}
                  gitStatus={gitStatus}
                  onToggleDir={onToggleDir}
                  onOpenFile={onOpenFile}
                />
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
