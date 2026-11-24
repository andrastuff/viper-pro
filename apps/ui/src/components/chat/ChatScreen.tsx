"use client";

import * as React from "react";
import { Suspense, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { History, Layers, PanelLeftOpen, SquarePen, X } from "lucide-react";
import { ChatProvider, useChat } from "@/lib/chat/use-chat";
import { I18nProvider, useI18n } from "@/lib/i18n";
import { usePrefs } from "@/lib/prefs";
import { requestClose } from "@/lib/embed/bridge";
import { ViperIcon } from "@/components/ui/viper-icon";
import { cn } from "@/lib/utils";
import { ApprovalCard } from "./ApprovalCard";
import { ChatErrorBanner } from "./ChatErrorBanner";
import { ClarificationBox } from "./ClarificationBox";
import { Composer, fillComposer } from "./Composer";
import { HistoryList } from "./HistoryList";
import { SettingsDialog } from "./SettingsDialog";
import { RiskAcknowledgementGate } from "./RiskAcknowledgement";
import { IconButton, Sidebar } from "./Sidebar";
import { Thread } from "./Thread";
import { ArtifactPanel } from "./ArtifactPanel";
import { SkillsDialog } from "./SkillsDialog";
import { SystemStatusDialog } from "./SystemStatusDialog";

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
function useSuggestion() {
  const { driver } = useChat();
  const { effort } = usePrefs();
  return (prompt: string) => (prompt.endsWith(" ") ? fillComposer(prompt) : void driver.send(prompt, { effort }));
}

function Dock({ compact }: { readonly compact: boolean }) {
  return (
    <div className={cn("mx-auto flex w-full shrink-0 flex-col gap-2 bg-background", compact
      ? "px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]" : "max-w-3xl px-4 pb-4")}>
      <ChatErrorBanner />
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
  setSidebarOpen: React.Dispatch<React.SetStateAction<boolean | null>>,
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
        setSidebarOpen(true);
        setTimeout(() => window.dispatchEvent(new CustomEvent("viper:focus-search")), 50);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [status, driver, setSidebarOpen]);
}

function useChatEvents(handlers: {
  newChat: () => void;
  setStatusOpen: (v: boolean) => void;
  setSkillsOpen: (v: boolean) => void;
  setSettingsOpen: (v: boolean) => void;
}) {
  React.useEffect(() => {
    const onNew = () => handlers.newChat();
    const onStatus = () => handlers.setStatusOpen(true);
    const onSkills = () => handlers.setSkillsOpen(true);
    const onSettings = () => handlers.setSettingsOpen(true);
    window.addEventListener("viper:new-chat", onNew);
    window.addEventListener("viper:open-status", onStatus);
    window.addEventListener("viper:open-skills", onSkills);
    window.addEventListener("viper:open-settings", onSettings);
    return () => {
      window.removeEventListener("viper:new-chat", onNew);
      window.removeEventListener("viper:open-status", onStatus);
      window.removeEventListener("viper:open-skills", onSkills);
      window.removeEventListener("viper:open-settings", onSettings);
    };
  }, [handlers]);
}

function PageHeader({
  sidebarOpen,
  onOpenSidebar,
  onNewChat,
  onToggleArtifacts,
  t,
}: {
  readonly sidebarOpen: boolean;
  readonly onOpenSidebar: () => void;
  readonly onNewChat: () => void;
  readonly onToggleArtifacts: () => void;
  readonly t: ReturnType<typeof useI18n>["t"];
}) {
  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-1 px-2">
      <div className="flex items-center gap-1">
        {!sidebarOpen ? (
          <>
            <IconButton label={t.nav.toggleSidebar} onClick={onOpenSidebar}><PanelLeftOpen /></IconButton>
            <IconButton label={t.nav.newChat} onClick={onNewChat}><SquarePen /></IconButton>
          </>
        ) : null}
      </div>
      <div className="flex items-center gap-1">
        <IconButton label={t.artifacts.toggle} onClick={onToggleArtifacts}><Layers /></IconButton>
      </div>
    </header>
  );
}

function PageLayout() {
  const { state, driver } = useChat();
  const { t } = useI18n();
  const router = useRouter();
  const onSuggestion = useSuggestion();
  const desktop = React.useSyncExternalStore(subscribeDesktop, isDesktop, () => true);
  const [override, setSidebarOpen] = React.useState<boolean | null>(null);
  const sidebarOpen = override ?? desktop;
  const [artifactsOpen, setArtifactsOpen] = React.useState(false);
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [skillsOpen, setSkillsOpen] = React.useState(false);
  const [statusOpen, setStatusOpen] = React.useState(false);
  const isMobile = () => !isDesktop();

  useChatKeyboardShortcuts(state.status, driver, setSidebarOpen);

  const newChat = React.useCallback(() => {
    try { localStorage.removeItem("viper:last_conversation_id"); } catch {}
    driver.reset();
    router.push("/chat");
    if (isMobile()) setSidebarOpen(false);
  }, [driver, router]);

  useChatEvents({ newChat, setStatusOpen, setSkillsOpen, setSettingsOpen });

  const select = (id: string) => {
    router.push(`/chat/${encodeURIComponent(id)}`);
    if (isMobile()) setSidebarOpen(false);
  };

  return (
    <div className="flex h-dvh overflow-hidden bg-background text-foreground">
      <Suspense fallback={null}><OpenFromUrl /></Suspense>
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} onNewChat={newChat} onSelect={select}
        onOpenSettings={() => { setSettingsOpen(true); if (isMobile()) setSidebarOpen(false); }}
        onOpenSkills={() => { setSkillsOpen(true); if (isMobile()) setSidebarOpen(false); }} />
      <main className="flex min-w-0 flex-1 flex-col">
        <PageHeader
          sidebarOpen={sidebarOpen}
          onOpenSidebar={() => setSidebarOpen(true)}
          onNewChat={newChat}
          onToggleArtifacts={() => setArtifactsOpen(!artifactsOpen)}
          t={t}
        />
        <div className="flex flex-1 min-h-0 overflow-hidden">
          <div className="flex flex-1 flex-col min-w-0">
            <Thread onSuggestion={onSuggestion} />
            <Dock compact={false} />
          </div>
          <ArtifactPanel open={artifactsOpen} onClose={() => setArtifactsOpen(false)} />
        </div>
      </main>
      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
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
  const onSuggestion = useSuggestion();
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

  const newChat = () => { driver.reset(); setHistoryOpen(false); };

  return (
    <div className="relative flex h-dvh min-h-0 flex-col overflow-hidden bg-background text-foreground">
      <header className="flex h-14 shrink-0 items-center gap-0.5 border-b border-border px-2">
        <div className="flex min-w-0 flex-1 items-center gap-2 px-1.5">
          <span aria-hidden className="flex size-6 items-center justify-center rounded-md bg-[var(--brand-viper)] text-white">
            <ViperIcon size={13} />
          </span>
          <span className="truncate text-sm font-semibold">Ask Viper</span>
        </div>
        <IconButton label={t.nav.history} onClick={() => setHistoryOpen((value) => !value)}
          className={historyOpen ? "bg-accent text-foreground" : undefined}><History /></IconButton>
        <IconButton label={t.nav.newChat} onClick={newChat}><SquarePen /></IconButton>
        <span aria-hidden className="mx-1 h-5 w-px bg-border" />
        <IconButton label={t.nav.closePanel} onClick={() => requestClose()}><X /></IconButton>
      </header>
      {historyOpen ? (
        <div role="dialog" aria-label={t.history.title} className="absolute inset-x-0 bottom-0 top-14 z-20 flex flex-col bg-background">
          <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-2">
            <h2 className="text-sm font-medium">{t.history.title}</h2>
            <IconButton label={t.nav.close} onClick={() => setHistoryOpen(false)}><X /></IconButton>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-3">
            <HistoryList enabled onSelect={(id) => { void driver.open(id); setHistoryOpen(false); }} onActiveDeleted={newChat} />
          </div>
        </div>
      ) : null}
      <Thread compact onSuggestion={onSuggestion} />
      <Dock compact />
    </div>
  );
}
