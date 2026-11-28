"use client";

import * as React from "react";
import {
  FolderClosed,
  FolderKanban,
  GitBranch,
  ListTodo,
  MessageSquare,
  Plug,
  Plus,
  Search,
  WandSparkles,
  X,
} from "lucide-react";
import { PluginsSection } from "@/components/plugins/PluginsSection";
import { standaloneAuth } from "@/lib/auth/session";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import { projectOf, PROJECTS_HOME, setOpenProject, useProjects } from "@/lib/projects";
import { cn } from "@/lib/utils";
import { GitChanges } from "./GitChanges";
import { HistoryList } from "./HistoryList";
import { ProfileMenu } from "./ProfileMenu";
import { SidebarExplorerPanel } from "./SidebarExplorerPanel";
import { SidebarPlannerPanel } from "./SidebarPlannerPanel";
import { SidebarSkillsPanel } from "./SidebarSkillsPanel";
import { useConversations } from "./use-conversations";

export type SidebarView = "chats" | "planner" | "search" | "git" | "explorer" | "skills" | "plugins";

export interface SidebarProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onOpen?: () => void;
  readonly onNewChat: () => void;
  readonly onSelect: (id: string) => void;
  readonly onOpenSettings: () => void;
  readonly onOpenSkills?: () => void;
  readonly onOpenArtifacts?: () => void;
  readonly onOpenSearch?: () => void;
  readonly onRunSkill?: (prompt: string) => void;
}

function useGitChangeCount(): number {
  const [count, setCount] = React.useState(0);
  React.useEffect(() => {
    let active = true;
    const load = () => {
      fetch("/api/git", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { changes?: unknown[] } | null) => {
          if (active && Array.isArray(data?.changes)) setCount(data.changes.length);
        })
        .catch(() => {});
    };
    load();
    const onFocus = () => load();
    window.addEventListener("focus", onFocus);
    return () => {
      active = false;
      window.removeEventListener("focus", onFocus);
    };
  }, []);
  return count;
}

const SIDEBAR_WIDTH_KEY = "viper:sidebar-width:v1";
const DEFAULT_SIDEBAR_WIDTH = 310;
const MIN_SIDEBAR_WIDTH = 240;
const MAX_SIDEBAR_WIDTH = 520;

function useResizableSidebarWidth() {
  const [width, setWidth] = React.useState(DEFAULT_SIDEBAR_WIDTH);
  const [dragging, setDragging] = React.useState(false);

  React.useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
      if (Number.isFinite(saved) && saved >= MIN_SIDEBAR_WIDTH && saved <= MAX_SIDEBAR_WIDTH) {
        setWidth(saved);
      }
    } catch {}
  }, []);

  const startResize = React.useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    setDragging(true);
    let latest = startWidth;

    const onMove = (ev: PointerEvent) => {
      latest = Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, startWidth + (ev.clientX - startX)));
      setWidth(latest);
    };
    const onUp = () => {
      setDragging(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      try {
        localStorage.setItem(SIDEBAR_WIDTH_KEY, String(latest));
      } catch {}
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }, [width]);

  const resetWidth = React.useCallback(() => {
    setWidth(DEFAULT_SIDEBAR_WIDTH);
    try {
      localStorage.setItem(SIDEBAR_WIDTH_KEY, String(DEFAULT_SIDEBAR_WIDTH));
    } catch {}
  }, []);

  return { width, dragging, startResize, resetWidth };
}

/** VS Code-style Activity Bar + collapsible Side Panel (Chats & Source Control) using Viper's existing theme. */
export function Sidebar({
  open,
  onClose,
  onOpen,
  onNewChat,
  onSelect,
  onOpenSettings,
  onRunSkill,
}: SidebarProps) {
  const { t, locale } = useI18n();
  const isEn = locale === "en";
  const [activeView, setActiveView] = React.useState<SidebarView>("chats");
  const gitCount = useGitChangeCount();
  const { width, dragging, startResize, resetWidth } = useResizableSidebarWidth();

  React.useEffect(() => {
    const onOpenPlan = () => {
      setActiveView("planner");
      if (!open) onOpen?.();
    };
    window.addEventListener("viper:open-plan", onOpenPlan);
    return () => {
      window.removeEventListener("viper:open-plan", onOpenPlan);
    };
  }, [open, onOpen]);

  const selectView = (view: SidebarView) => {
    if (view === "chats") {
      setOpenProject(null);
    }
    if (open && activeView === view) {
      onClose();
      return;
    }
    setActiveView(view);
    if (!open) onOpen?.();
  };

  return (
    <>
      <div
        aria-hidden
        onClick={onClose}
        className={cn("fixed inset-0 z-30 bg-black/40 backdrop-blur-xs md:hidden", open ? "block" : "hidden")}
      />
      <div
        className={cn(
          "z-40 flex h-dvh shrink-0",
          "fixed inset-y-0 left-0 md:static",
          open ? "flex" : "hidden md:flex",
        )}
      >
        <ActivityBar
          open={open}
          activeView={activeView}
          gitCount={gitCount}
          onSelectView={selectView}
          onOpenSettings={onOpenSettings}
        />
        {open ? (
          <aside
            aria-label={
              activeView === "git"
                ? (isEn ? "Source Control" : "Kontrol Sumber")
                : activeView === "search"
                  ? t.nav.search
                  : activeView === "explorer"
                    ? (isEn ? "Explorer" : "Penjelajah")
                    : activeView === "skills"
                      ? (t.nav.skills ?? "Skills")
                      : activeView === "plugins"
                        ? "Plugins"
                        : t.history.title
            }
            style={{ width: `${width}px` }}
            className={cn(
              "relative flex h-dvh shrink-0 flex-col border-r border-border/60 glass-bar",
              dragging && "select-none",
            )}
          >
            {activeView === "git" ? (
              <>
                <div className="flex h-12 shrink-0 items-center justify-between border-b border-border/60 px-3">
                  <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    {isEn ? "Source Control" : "Kontrol Sumber"}
                  </span>
                </div>
                <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
                  <GitChanges />
                </div>
              </>
            ) : activeView === "planner" ? (
              <SidebarPlannerPanel enabled={open && activeView === "planner"} />
            ) : activeView === "search" ? (
              <SidebarSearchPanel
                enabled={open && activeView === "search"}
                onNewChat={onNewChat}
                onSelect={onSelect}
              />
            ) : activeView === "explorer" ? (
              <SidebarExplorerPanel enabled={open && activeView === "explorer"} />
            ) : activeView === "skills" ? (
              <SidebarSkillsPanel enabled={open && activeView === "skills"} onRunSkill={onRunSkill} />
            ) : activeView === "plugins" ? (
              <>
                <div className="flex h-12 shrink-0 items-center justify-between border-b border-border/60 px-3">
                  <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Plugins
                  </span>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto p-3">
                  <PluginsSection hideCardWrapper />
                </div>
              </>
            ) : (
              <>
                <div className="flex h-12 shrink-0 items-center justify-between border-b border-border/60 px-3">
                  <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    {t.history.title}
                  </span>
                  <div className="flex items-center gap-0.5">
                    <IconButton label={t.nav.search} onClick={() => selectView("search")}>
                      <Search />
                    </IconButton>
                    <IconButton label={t.nav.newChat} onClick={onNewChat}>
                      <Plus />
                    </IconButton>
                  </div>
                </div>
                <div className="min-h-0 flex-1 flex flex-col px-2 pb-2 pt-2">
                  <HistoryList onSelect={onSelect} onActiveDeleted={onNewChat} enabled={open && activeView === "chats"} />
                </div>
              </>
            )}
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={isEn ? "Resize sidebar" : "Ubah lebar sidebar"}
              title={isEn ? "Drag to resize (double-click to reset)" : "Geser untuk ubah lebar (klik ganda untuk reset)"}
              onPointerDown={startResize}
              onDoubleClick={resetWidth}
              className={cn(
                "hidden md:block absolute inset-y-0 -right-1 z-20 w-2 cursor-col-resize transition-colors",
                dragging ? "bg-[var(--brand-viper)]/50" : "hover:bg-[var(--brand-viper)]/30",
              )}
            />
          </aside>
        ) : null}
      </div>
    </>
  );
}

function ActivityBar({
  open,
  activeView,
  gitCount,
  onSelectView,
  onOpenSettings,
}: {
  readonly open: boolean;
  readonly activeView: SidebarView;
  readonly gitCount: number;
  readonly onSelectView: (view: SidebarView) => void;
  readonly onOpenSettings: () => void;
}) {
  const { t, locale } = useI18n();
  const isEn = locale === "en";
  const showPlugins = standaloneAuth();
  return (
    <nav
      aria-label="Activity Bar"
      className="flex h-dvh w-12 shrink-0 flex-col items-center gap-2 border-r border-border/60 py-3 glass-bar"
    >
      <ActivityButton
        label={t.history.title}
        active={open && activeView === "chats"}
        onClick={() => onSelectView("chats")}
      >
        <MessageSquare />
      </ActivityButton>
      <ActivityButton
        label={t.nav.projects}
        onClick={() => setOpenProject(PROJECTS_HOME)}
      >
        <FolderKanban />
      </ActivityButton>
      <ActivityButton
        label={isEn ? "Dev Planner" : "Rencana Dev"}
        active={open && activeView === "planner"}
        onClick={() => onSelectView("planner")}
      >
        <ListTodo />
      </ActivityButton>
      <ActivityButton
        label={isEn ? "Source Control" : "Kontrol Sumber"}
        active={open && activeView === "git"}
        badge={gitCount > 0 ? gitCount : undefined}
        onClick={() => onSelectView("git")}
      >
        <GitBranch />
      </ActivityButton>
      <ActivityButton
        label={isEn ? "Explorer" : "Penjelajah"}
        active={open && activeView === "explorer"}
        onClick={() => onSelectView("explorer")}
      >
        <FolderClosed />
      </ActivityButton>
      <ActivityButton
        label={t.nav.skills ?? "Skills"}
        active={open && activeView === "skills"}
        onClick={() => onSelectView("skills")}
      >
        <WandSparkles className="!size-4" />
      </ActivityButton>
      {showPlugins ? (
        <ActivityButton
          label="Plugins"
          active={open && activeView === "plugins"}
          onClick={() => onSelectView("plugins")}
        >
          <Plug />
        </ActivityButton>
      ) : null}
      <div className="mt-auto flex w-full flex-col items-center gap-1 border-t border-border/40 pt-2">
        <ProfileMenu iconOnly onOpenSettings={onOpenSettings} />
      </div>
    </nav>
  );
}

function ActivityButton({
  label,
  active = false,
  badge,
  onClick,
  children,
}: {
  readonly label: string;
  readonly active?: boolean;
  readonly badge?: number;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-pressed={active}
      className={cn(
        "relative flex size-9 items-center justify-center rounded-xl outline-none transition-all active:scale-95 focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-[18px] [&_svg]:stroke-[2.15]",
        active
          ? "bg-foreground/[0.09] text-foreground"
          : "text-foreground/70 hover:bg-accent hover:text-foreground",
      )}
    >
      {active ? (
        <span
          aria-hidden
          className="absolute left-0 top-2 bottom-2 w-[2.5px] rounded-r-full bg-[var(--brand-viper)]"
        />
      ) : null}
      {children}
      {badge !== undefined ? (
        <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--brand-viper)] px-1 text-[9.5px] font-semibold leading-none text-white shadow-xs">
          {badge > 99 ? "99+" : badge}
        </span>
      ) : null}
    </button>
  );
}

function SidebarSearchPanel({
  enabled,
  onNewChat,
  onSelect,
}: {
  readonly enabled: boolean;
  readonly onNewChat: () => void;
  readonly onSelect: (id: string) => void;
}) {
  const { t, locale } = useI18n();
  const isEn = locale === "en";
  const { state, driver } = useChat();
  const projects = useProjects();
  const list = useConversations(driver, state.conversationId, state.status, enabled);
  const [query, setQuery] = React.useState("");
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (enabled) inputRef.current?.focus();
  }, [enabled]);

  const needle = query.trim().toLocaleLowerCase();
  const matches = React.useMemo(
    () =>
      (list ?? [])
        .filter((item) => needle === "" || item.title.toLocaleLowerCase().includes(needle))
        .toSorted((a, b) => b.updatedAt - a.updatedAt),
    [list, needle],
  );

  return (
    <>
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-border/60 px-3">
        <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          {t.nav.search}
        </span>
        <IconButton label={t.nav.newChat} onClick={onNewChat}>
          <Plus />
        </IconButton>
      </div>
      <div className="border-b border-border/50 p-2.5">
        <div className="flex items-center gap-2 rounded-xl border border-border/70 bg-background/70 px-2.5 py-1.5 focus-within:border-[var(--brand-viper)]/60 focus-within:ring-2 focus-within:ring-[var(--brand-viper)]/15">
          <Search aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.nav.searchPlaceholder}
            aria-label={t.history.search}
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label={isEn ? "Clear search" : "Hapus pencarian"}
              className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          ) : null}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {matches.length === 0 ? (
          <p className="px-2 py-4 text-center text-xs text-muted-foreground">
            {needle
              ? (isEn ? "No matching chats found." : "Tidak ada obrolan yang cocok.")
              : (isEn ? "No chat history yet." : "Belum ada riwayat obrolan.")}
          </p>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {matches.map((item) => {
              const active = item.id === state.conversationId;
              const proj = projectOf(projects, item.id);
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(item.id)}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[13px] transition-colors",
                      active
                        ? "bg-foreground/[0.08] font-medium text-foreground"
                        : "text-muted-foreground hover:bg-accent hover:text-foreground",
                    )}
                  >
                    <MessageSquare className="size-3.5 shrink-0 opacity-70" />
                    <span className="min-w-0 flex-1 truncate">{item.title}</span>
                    {proj ? (
                      <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        {proj.name}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}

export function IconButton({ label, onClick, children, className }: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
  readonly className?: string;
}) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label}
      className={cn("flex size-8 items-center justify-center rounded-[10px] text-muted-foreground outline-none transition-all hover:bg-accent hover:text-foreground active:scale-95 focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-[17px]", className)}>
      {children}
    </button>
  );
}
