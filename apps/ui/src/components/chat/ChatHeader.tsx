"use client";

import * as React from "react";
import { ChevronRight, FolderClosed, Globe, Layers, PanelLeftOpen, Pin, SquarePen, Terminal } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import { usePrefs } from "@/lib/prefs";
import { projectOf, useProjects } from "@/lib/projects";
import { cn } from "@/lib/utils";
import { ContextWindowBadge } from "./ContextWindowBadge";
import { IconButton } from "./Sidebar";
import { useConversations } from "./use-conversations";

export interface ChatHeaderProps {
  readonly sidebarOpen: boolean;
  readonly onOpenSidebar: () => void;
  readonly onNewChat: () => void;
  readonly artifactsOpen: boolean;
  readonly hasCodeGraph?: boolean;
  readonly onToggleArtifacts: () => void;
  readonly terminalOpen?: boolean;
  readonly onToggleTerminal?: () => void;
}

/**
 * Top bar of /chat (Claude-style): sidebar controls when the sidebar is hidden, a breadcrumb
 * "Project › Chat title" in the middle, and the context meter + artifacts toggle grouped on the right.
 */
export function ChatHeader({
  sidebarOpen,
  onOpenSidebar,
  onNewChat,
  artifactsOpen,
  hasCodeGraph = false,
  onToggleArtifacts,
  terminalOpen = false,
  onToggleTerminal,
}: ChatHeaderProps) {
  const { t, locale, setLocale } = useI18n();
  return (
    <header className="sticky top-0 z-10 grid h-12 shrink-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center md:grid-cols-[minmax(0,1fr)_auto] gap-2 border-b border-border/40 px-3 glass-bar">
      <div className="flex items-center gap-0.5 md:hidden">
        {!sidebarOpen ? (
          <>
            <IconButton label={t.nav.toggleSidebar} onClick={onOpenSidebar}><PanelLeftOpen /></IconButton>
            <IconButton label={t.nav.newChat} onClick={onNewChat}><SquarePen /></IconButton>
          </>
        ) : null}
      </div>
      <Breadcrumb />
      <div className="flex items-center gap-1.5">
        <ContextWindowBadge />
        <button
          type="button"
          onClick={() => setLocale(locale === "en" ? "id" : "en")}
          title={locale === "en" ? "Switch language to Indonesian" : "Ganti bahasa ke English"}
          aria-label={locale === "en" ? "Switch language to Indonesian" : "Ganti bahasa ke English"}
          className="flex h-7 items-center gap-1 rounded-full border border-border/70 bg-muted/40 px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <Globe className="size-3 shrink-0" />
          <span>{locale === "en" ? "EN" : "ID"}</span>
        </button>
        {onToggleTerminal ? (
          <IconButton
            label={
              locale === "en"
                ? (terminalOpen ? "Hide Terminal (⌘`)" : "Show Terminal (⌘`)")
                : (terminalOpen ? "Sembunyikan Terminal (⌘`)" : "Tampilkan Terminal (⌘`)")
            }
            onClick={onToggleTerminal}
            className={cn(terminalOpen && "bg-[var(--brand-viper)]/12 text-[var(--brand-viper)] hover:bg-[var(--brand-viper)]/18 hover:text-[var(--brand-viper)]")}
          >
            <Terminal className="size-4" />
          </IconButton>
        ) : null}
        <div className="relative">
          <IconButton label={t.artifacts.toggle} onClick={onToggleArtifacts}
            className={cn(artifactsOpen && "bg-[var(--brand-viper)]/12 text-[var(--brand-viper)] hover:bg-[var(--brand-viper)]/18 hover:text-[var(--brand-viper)]")}>
            <Layers />
          </IconButton>
          {hasCodeGraph && !artifactsOpen ? <span aria-hidden title={locale === "en" ? "Active Code Graph available" : "Code Graph aktif tersedia"} className="pointer-events-none absolute top-1.5 right-1.5 size-2 rounded-full bg-[var(--brand-viper)]" /> : null}
        </div>
      </div>
    </header>
  );
}

/** "FINANCE › Laporan Keuangan" for the open chat; nothing on a new chat. */
function Breadcrumb() {
  const { state, driver } = useChat();
  const projects = useProjects();
  const { pinned } = usePrefs();
  const list = useConversations(driver, state.conversationId, state.status, state.conversationId !== null);
  const id = state.conversationId;
  const title = id ? list?.find((item) => item.id === id)?.title : undefined;
  if (!id || !title) return <div />;
  const project = projectOf(projects, id);
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center justify-center gap-1.5 text-[13px]">
      {project ? (
        <>
          <span className="flex min-w-0 shrink items-center gap-1.5 text-muted-foreground">
            <FolderClosed className="size-3.5 shrink-0 text-[var(--brand-viper)]" />
            <span className="truncate max-w-40">{project.name}</span>
          </span>
          <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground/60" />
        </>
      ) : null}
      <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground" aria-current="page" title={title}>
        {pinned.includes(id) ? <Pin aria-hidden className="size-3 shrink-0 rotate-45 text-muted-foreground" /> : null}
        <span className="max-w-[min(32rem,100%)] truncate">{title}</span>
      </span>
    </nav>
  );
}
