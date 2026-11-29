"use client";

import * as React from "react";
import { Suspense, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { History, SquarePen, X } from "lucide-react";
import { ChatProvider, useChat } from "@/lib/chat/use-chat";
import { I18nProvider, useI18n } from "@/lib/i18n";
import { useSendOptions } from "@/lib/chat/use-send-options";
import { requestClose } from "@/lib/embed/bridge";
import { ViperBadge } from "@/components/ui/viper-icon";
import { cn } from "@/lib/utils";
import { ApprovalCard } from "./ApprovalCard";
import { ChatErrorBanner } from "./ChatErrorBanner";
import { ClarificationBox } from "./ClarificationBox";
import { Composer, fillComposer } from "./Composer";
import { DockedThread } from "./DockedThread";
import { HistoryList } from "./HistoryList";
import { SearchDialog } from "./SearchDialog";
import { SettingsDialog } from "./SettingsDialog";
import { OPEN_SETTINGS_EVENT, openSettingsTab, type SettingsTab } from "@/lib/settings/navigation";
import { RiskAcknowledgementGate } from "./RiskAcknowledgement";
import { IconButton, Sidebar } from "./Sidebar";
import { ArtifactPanel } from "./ArtifactPanel";
import { SkillsDialog } from "./SkillsDialog";
import { SystemStatusDialog } from "./SystemStatusDialog";
import { ContextReminderBanner } from "./ContextReminderBanner";
import { ChatHeader } from "./ChatHeader";
import { BottomTerminal } from "./BottomTerminal";
import { ProjectPage } from "./ProjectPage";
import { ProjectsHome } from "./ProjectsHome";
import { moveConversation, PROJECTS_HOME, setOpenProject, setPendingProject, takePendingProject, useOpenProjectId, useProjects } from "@/lib/projects";
import { EmptyHero } from "./EmptyHero";
import { CodeReviewDrawer } from "./CodeReviewDrawer";

export interface ChatScreenProps {
  /** `page` = full page (/chat), `embed` = narrow panel inside another app (/embed). */
  readonly variant: "page" | "embed";
}

export function ChatScreen({ variant }: ChatScreenProps) {
  return (
    <ChatProvider>
      <I18nProvider>
        {variant === "page" ? <PageLayout /> : <EmbedLayout />}
      </I18nProvider>
    </ChatProvider>
  );
}

const DESKTOP = "(min-width: 768px)";
const isDesktop = () => window.matchMedia(DESKTOP).matches;
function subscribeDesktop(listener: () => void) {
  const query = window.matchMedia(DESKTOP);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

/** Starter questions that end with a space need a name: they go into the composer instead of being sent. */
function useSuggestion(compact = false) {
  const { driver } = useChat();
  const options = useSendOptions(compact);
  return (prompt: string) => (prompt.endsWith(" ") ? fillComposer(prompt) : void driver.send(prompt, options));
}

function Dock({ compact }: { readonly compact: boolean }) {
  return (
    <div className={cn("pointer-events-none mx-auto flex w-full shrink-0 flex-col gap-2 [&>*]:pointer-events-auto", compact
      ? "px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]" : "max-w-4xl px-5 pb-5")}>
      <ChatErrorBanner />
      <ContextReminderBanner />
      <ApprovalCard />
      <ClarificationBox />
      <Composer compact={compact} />
    </div>
  );
}

function OpenFromUrl() {
  const params = useParams<{ conversationId?: string }>();
  const { state, driver } = useChat();
  const id = params?.conversationId;

  useEffect(() => {
    if (state.conversationId && typeof window !== "undefined") {
      try { localStorage.setItem("viper:last_conversation_id", state.conversationId); } catch {}
      const targetUrl = `/chat/${encodeURIComponent(state.conversationId)}`;
      if (window.location.pathname !== targetUrl && !window.location.pathname.startsWith("/embed")) {
        window.history.replaceState(null, "", targetUrl);
      }
    }
  }, [state.conversationId]);

  useEffect(() => {
    if (id && driver.getState().conversationId !== id) {
      void driver.open(id);
    } else if (!id && typeof window !== "undefined") {
      setOpenProject(null);
      try {
        const lastId = localStorage.getItem("viper:last_conversation_id");
        if (lastId && driver.getState().conversationId !== lastId) {
          void driver.open(lastId);
        }
      } catch {}
    }
  }, [driver, id]);
  return null;
}

function useChatKeyboardShortcuts(
  status: string,
  driver: { readonly stop: () => Promise<void> },
  openSearch: () => void,
) {
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (document.querySelector('[aria-modal="true"]')) return;
        const busy = status === "running" || status === "queued" || status === "waiting_for_approval";
        if (busy) {
          event.preventDefault();
          void driver.stop();
        }
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        openSearch();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [status, driver, openSearch]);
}

function useSettingsState() {
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [target, setTarget] = React.useState<{ tab?: SettingsTab; agentId?: string; version: number }>({ version: 0 });
  React.useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ tab?: SettingsTab; agentId?: string }>).detail;
      setTarget(previous => ({ ...detail, version: previous.version + 1 }));
      setSettingsOpen(true);
    };
    window.addEventListener(OPEN_SETTINGS_EVENT, handler);
    return () => window.removeEventListener(OPEN_SETTINGS_EVENT, handler);
  }, []);
  return { settingsOpen, setSettingsOpen, target };
}

function usePageSlashEvents(
  onNewChat: () => void,
  setSkillsOpen: (open: boolean) => void,
  setStatusOpen: (open: boolean) => void,
) {
  const newChatRef = React.useRef(onNewChat);
  React.useEffect(() => { newChatRef.current = onNewChat; });
  React.useEffect(() => {
    const onNew = () => newChatRef.current();
    const onSkills = () => setSkillsOpen(true);
    const onStatus = () => setStatusOpen(true);
    const onPlugins = () => openSettingsTab("plugins");
    window.addEventListener("viper:new-chat", onNew);
    window.addEventListener("viper:open-skills", onSkills);
    window.addEventListener("viper:open-status", onStatus);
    window.addEventListener("viper:open-plugins", onPlugins);
    return () => {
      window.removeEventListener("viper:new-chat", onNew);
      window.removeEventListener("viper:open-skills", onSkills);
      window.removeEventListener("viper:open-status", onStatus);
      window.removeEventListener("viper:open-plugins", onPlugins);
    };
  }, [setSkillsOpen, setStatusOpen]);
}

function PageLayout() {
  const { state, driver } = useChat();
  const router = useRouter();
  const onSuggestion = useSuggestion();
  const desktop = React.useSyncExternalStore(subscribeDesktop, isDesktop, () => true);
  const [override, setSidebarOpen] = React.useState<boolean | null>(null);
  const sidebarOpen = override ?? desktop;
  const [artifactsOpen, setArtifactsOpen] = React.useState(false);
  const { settingsOpen, setSettingsOpen, target } = useSettingsState();
  const [skillsOpen, setSkillsOpen] = React.useState(false);
  const [statusOpen, setStatusOpen] = React.useState(false);
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [terminalOpen, setTerminalOpen] = React.useState(false);
  const [terminalMaximized, setTerminalMaximized] = React.useState(false);

  useEffect(() => {
    const handleOpenReview = (e: Event) => {
      const custom = e as CustomEvent<{ path: string }>;
      if (custom.detail?.path) {
        setArtifactsOpen(true);
      }
    };
    window.addEventListener("viper:open-diff-review", handleOpenReview);
    return () => {
      window.removeEventListener("viper:open-diff-review", handleOpenReview);
    };
  }, []);
  const openSearch = React.useCallback(() => setSearchOpen(true), []);
  const isMobile = () => !isDesktop();

  useChatKeyboardShortcuts(state.status, driver, openSearch);
  const projects = useProjects();
  const openId = useOpenProjectId();
  const projectsHome = openId === PROJECTS_HOME;
  const openProject = projects.find((project) => project.id === openId) ?? null;

  // A chat started from a project page is filed into that project as soon as it has an id.
  React.useEffect(() => {
    if (!state.conversationId) return;
    const pending = takePendingProject();
    if (pending) moveConversation(state.conversationId, pending);
  }, [state.conversationId]);

  React.useEffect(() => {
    const onOpen = () => setArtifactsOpen(true);
    const onOpenTerm = () => setTerminalOpen(true);
    const onToggleTerm = () => setTerminalOpen((v) => !v);
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "`") {
        e.preventDefault();
        setTerminalOpen((v) => !v);
      }
    };

    window.addEventListener("viper:open-preview", onOpen);
    window.addEventListener("viper:open-artifacts", onOpen);
    window.addEventListener("viper:open-editor", onOpen);
    window.addEventListener("viper:open-diagnostics", onOpen);
    window.addEventListener("viper:open-terminal", onOpenTerm);
    window.addEventListener("viper:toggle-terminal", onToggleTerm);
    window.addEventListener("keydown", onKey);

    return () => {
      window.removeEventListener("viper:open-preview", onOpen);
      window.removeEventListener("viper:open-artifacts", onOpen);
      window.removeEventListener("viper:open-editor", onOpen);
      window.removeEventListener("viper:open-diagnostics", onOpen);
      window.removeEventListener("viper:open-terminal", onOpenTerm);
      window.removeEventListener("viper:toggle-terminal", onToggleTerm);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  const prevArtifactsOpenRef = React.useRef(artifactsOpen);
  const sidebarBeforePreviewRef = React.useRef<boolean | null>(null);
  React.useEffect(() => {
    const wasOpen = prevArtifactsOpenRef.current;
    prevArtifactsOpenRef.current = artifactsOpen;
    if (!wasOpen && artifactsOpen) {
      sidebarBeforePreviewRef.current = sidebarOpen;
      if (sidebarOpen) setSidebarOpen(false);
    } else if (wasOpen && !artifactsOpen) {
      if (sidebarBeforePreviewRef.current === true) setSidebarOpen(true);
      sidebarBeforePreviewRef.current = null;
    }
  }, [artifactsOpen, sidebarOpen]);

  const newChat = () => {
    setOpenProject(null);
    try { localStorage.removeItem("viper:last_conversation_id"); } catch {}
    driver.reset();
    router.push("/chat");
    if (isMobile()) setSidebarOpen(false);
  };
  usePageSlashEvents(newChat, setSkillsOpen, setStatusOpen);
  const select = (id: string) => {
    setPendingProject(null);
    setOpenProject(null);
    router.push(`/chat/${encodeURIComponent(id)}`); // OpenFromUrl opens it (once)
    if (isMobile()) setSidebarOpen(false);
  };

  const hasCodeGraph = React.useMemo(() => state.messages.some((m) =>
    m.tools.some((tool) => /^os_(?:file_(?:read|write|edit)|code_(?:outline|navigate)|repo_map|project_check)$/.test(tool.name)),
  ), [state.messages]);

  return (
    <div className="flex h-dvh overflow-hidden text-foreground">
      <Suspense fallback={null}><OpenFromUrl /></Suspense>
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} onOpen={() => setSidebarOpen(true)} onNewChat={newChat} onSelect={select}
        onOpenSettings={() => { setSettingsOpen(true); if (isMobile()) setSidebarOpen(false); }}
        onOpenSkills={() => { setSkillsOpen(true); if (isMobile()) setSidebarOpen(false); }}
        onOpenArtifacts={() => { setArtifactsOpen(true); if (isMobile()) setSidebarOpen(false); }}
        onOpenSearch={() => { openSearch(); if (isMobile()) setSidebarOpen(false); }}
        onRunSkill={(prompt) => fillComposer(prompt)} />
      <SearchDialog open={searchOpen} onClose={() => setSearchOpen(false)} onSelect={select} onNewChat={newChat}
        onOpenSkills={() => setSkillsOpen(true)} onOpenArtifacts={() => setArtifactsOpen(true)} onOpenSettings={() => setSettingsOpen(true)} />
      <main className="flex min-w-0 flex-1 flex-col">
        <ChatHeader sidebarOpen={sidebarOpen} onOpenSidebar={() => setSidebarOpen(true)} onToggleSidebar={() => setSidebarOpen((v) => !v)} onNewChat={newChat}
          artifactsOpen={artifactsOpen} hasCodeGraph={hasCodeGraph} onToggleArtifacts={() => setArtifactsOpen(!artifactsOpen)}
          terminalOpen={terminalOpen} onToggleTerminal={() => setTerminalOpen((v) => !v)} onOpenSearch={() => openSearch()} />
        <div className="flex flex-1 min-h-0 overflow-hidden">
          <div className="flex flex-1 flex-col min-w-0">
            {projectsHome ? (
              <ProjectsHome />
            ) : openProject ? (
              <ProjectPage project={openProject} onSelect={select}
                onNewChat={() => { const id = openProject.id; newChat(); setPendingProject(id); }} />
            ) : state.messages.length === 0 ? (
              <EmptyHero onSuggestion={onSuggestion} dock={<Dock compact={false} />} />
            ) : (
              <DockedThread onSuggestion={onSuggestion} dock={<Dock compact={false} />} />
            )}

            {/* Bottom Terminal Drawer */}
            <BottomTerminal
              open={terminalOpen}
              onClose={() => setTerminalOpen(false)}
              maximized={terminalMaximized}
              onToggleMaximize={() => setTerminalMaximized((m) => !m)}
            />
          </div>
        </div>
      </main>
      <ArtifactPanel open={artifactsOpen} onClose={() => setArtifactsOpen(false)} />
      <SettingsDialog key={target.version} open={settingsOpen} onClose={() => setSettingsOpen(false)}
        initialTab={target.tab} agentId={target.agentId} />
      <SkillsDialog open={skillsOpen} onClose={() => setSkillsOpen(false)} onRunSkill={(prompt) => fillComposer(prompt)} />
      <SystemStatusDialog open={statusOpen} onClose={() => setStatusOpen(false)} onNewChat={newChat} />
      <RiskAcknowledgementGate />
    </div>
  );
}

/** Narrow panel: title, history, new chat and close. Settings stay on the full chat page. */
function EmbedLayout() {
  const { driver } = useChat();
  const { t } = useI18n();
  const onSuggestion = useSuggestion(true);
  const [historyOpen, setHistoryOpen] = React.useState(false);

  useEffect(() => {
    if (!historyOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      // Fields and menus handle their own Escape first (cancel rename, clear search, close menu).
      if ((event.target as HTMLElement | null)?.closest?.('input, textarea, [role="menu"]')) return;
      event.preventDefault();
      setHistoryOpen(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [historyOpen]);

  const newChat = React.useCallback(() => { driver.reset(); setHistoryOpen(false); }, [driver]);
  useEffect(() => {
    window.addEventListener("viper:new-chat", newChat);
    return () => window.removeEventListener("viper:new-chat", newChat);
  }, [newChat]);

  return (
    <div className="relative flex h-dvh min-h-0 flex-col overflow-hidden text-foreground">
      <header className="flex h-14 shrink-0 items-center gap-0.5 border-b border-border/50 px-2 glass-bar">
        <div className="flex min-w-0 flex-1 items-center gap-2 px-1.5">
          <ViperBadge aria-hidden size={24} />
          <span className="truncate text-sm font-semibold">Ask Viper</span>
        </div>
        <IconButton label={t.nav.history} onClick={() => setHistoryOpen((value) => !value)}
          className={historyOpen ? "bg-accent text-foreground" : undefined}><History /></IconButton>
        <IconButton label={t.nav.newChat} onClick={newChat}><SquarePen /></IconButton>
        <span aria-hidden className="mx-1 h-5 w-px bg-border" />
        <IconButton label={t.nav.closePanel} onClick={() => requestClose()}><X /></IconButton>
      </header>
      {historyOpen ? (
        <div role="dialog" aria-label={t.history.title} className="absolute inset-x-0 bottom-0 top-14 z-20 flex flex-col glass-strong">
          <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-2">
            <h2 className="text-sm font-medium">{t.history.title}</h2>
            <IconButton label={t.nav.close} onClick={() => setHistoryOpen(false)}><X /></IconButton>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-3">
            <HistoryList enabled onSelect={(id) => { void driver.open(id); setHistoryOpen(false); }} onActiveDeleted={newChat} />
          </div>
        </div>
      ) : null}
      <DockedThread compact onSuggestion={onSuggestion} dock={<Dock compact />} />
    </div>
  );
}
