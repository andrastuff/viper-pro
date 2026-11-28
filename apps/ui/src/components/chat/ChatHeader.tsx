"use client";

import * as React from "react";
import { ChevronRight, FolderClosed, PanelBottom, PanelLeft, PanelLeftOpen, PanelRight, Pin, Search, SquarePen } from "lucide-react";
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
  readonly onToggleSidebar?: () => void;
  readonly onNewChat: () => void;
  readonly artifactsOpen: boolean;
  readonly hasCodeGraph?: boolean;
  readonly onToggleArtifacts: () => void;
  readonly terminalOpen?: boolean;
  readonly onToggleTerminal?: () => void;
  readonly onOpenSearch?: () => void;
}

/**
 * Top bar of /chat: sidebar controls on mobile, breadcrumb in the middle,
 * and context meter + VS Code-style layout toggles (left/bottom/right/search) on the right.
 */
export function ChatHeader({
  sidebarOpen,
  onOpenSidebar,
  onToggleSidebar,
  onNewChat,
  artifactsOpen,
  hasCodeGraph = false,
  onToggleArtifacts,
  terminalOpen = false,
  onToggleTerminal,
  onOpenSearch,
}: ChatHeaderProps) {
  const { t, locale } = useI18n();
  const isEn = locale === "en";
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
      <div className="flex items-center gap-1">
        <ContextWindowBadge />
        <div className="ml-1 flex items-center gap-0.5 [&_svg]:stroke-[2.1]">
          {onToggleSidebar ? (
            <IconButton
              label={t.nav.toggleSidebar}
              onClick={onToggleSidebar}
              className={cn(sidebarOpen && "bg-foreground/[0.09] text-foreground")}
            >
              <PanelLeft />
            </IconButton>
          ) : null}
          {onToggleTerminal ? (
            <IconButton
              label={
                isEn
                  ? (terminalOpen ? "Hide Terminal (⌘`)" : "Show Terminal (⌘`)")
                  : (terminalOpen ? "Sembunyikan Terminal (⌘`)" : "Tampilkan Terminal (⌘`)")
              }
              onClick={onToggleTerminal}
              className={cn(terminalOpen && "bg-foreground/[0.09] text-foreground")}
            >
              <PanelBottom />
            </IconButton>
          ) : null}
          <div className="relative">
            <IconButton
              label={t.artifacts.toggle}
              onClick={onToggleArtifacts}
              className={cn(artifactsOpen && "bg-foreground/[0.09] text-foreground")}
            >
              <PanelRight />
            </IconButton>
            {hasCodeGraph && !artifactsOpen ? (
              <span
                aria-hidden
                title={isEn ? "Active Code Graph available" : "Code Graph aktif tersedia"}
                className="pointer-events-none absolute top-1.5 right-1.5 size-2 rounded-full bg-[var(--brand-viper)]"
              />
            ) : null}
          </div>
          {onOpenSearch ? (
            <IconButton label={t.nav.search} onClick={onOpenSearch}>
              <Search />
            </IconButton>
          ) : null}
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
