"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight, Code2, FolderClosed, LogIn, PanelLeft, PanelLeftOpen, Plus, Search, Sparkles } from "lucide-react";
import Link from "next/link";
import { PluginsButton } from "@/components/plugins/PluginsButton";
import { useI18n } from "@/lib/i18n";
import { PROJECTS_HOME, setOpenProject } from "@/lib/projects";
import { ViperLogo } from "@/components/ui/viper-logo";
import { cn } from "@/lib/utils";
import { isProEdition } from "@/lib/edition";
import { HistoryList } from "./HistoryList";
import { ProfileMenu } from "./ProfileMenu";
import { NAV_ITEM_CLASS } from "./nav-item";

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
}

/** Full-page sidebar (/chat), Claude-style: window controls, main nav list, project/chat tree, account. */
export function Sidebar({ open, onClose, onOpen, onNewChat, onSelect, onOpenSettings, onOpenSkills, onOpenArtifacts, onOpenSearch }: SidebarProps) {
  const { t } = useI18n();
  return (
    <>
      {!open && onOpen ? <CollapsedRail onOpen={onOpen} onNewChat={onNewChat} onOpenSearch={onOpenSearch} onOpenArtifacts={onOpenArtifacts} onOpenSkills={onOpenSkills} /> : null}
      <div aria-hidden onClick={onClose}
        className={cn("fixed inset-0 z-30 bg-black/40 backdrop-blur-xs md:hidden", open ? "block" : "hidden")} />
      <aside
        aria-label={t.history.title}
        className={cn(
          "z-40 flex h-dvh w-[272px] shrink-0 flex-col border-r border-border/60 glass-bar",
          "fixed inset-y-0 left-0 md:static",
          open ? "flex" : "hidden",
        )}
      >
        <TopBar onClose={onClose} />
        <nav aria-label="Menu" className="flex flex-col gap-px px-2">
          <button type="button" onClick={onNewChat}
            className={cn(NAV_ITEM_CLASS, "bg-foreground/[0.07] font-medium text-foreground hover:bg-foreground/[0.1]")}>
            <Plus />
            <span>{t.nav.newChat}</span>
          </button>
          <NavItem icon={<Search />} label={t.nav.search} onClick={() => onOpenSearch?.()} />
          <NavItem icon={<FolderClosed />} label={t.nav.projects} onClick={() => { setOpenProject(PROJECTS_HOME); }} />
          {onOpenArtifacts ? <NavItem icon={<Code2 />} label={t.nav.artifacts} onClick={onOpenArtifacts} /> : null}
          {onOpenSkills ? <NavItem icon={<Sparkles />} label={t.nav.skills ?? "Skills"} onClick={onOpenSkills} /> : null}
          <PluginsButton />
        </nav>
        <div className="min-h-0 flex-1 flex flex-col px-2 pb-2 pt-4">
          <HistoryList onSelect={onSelect} onActiveDeleted={onNewChat} enabled={open} />
        </div>
        <div className="border-t border-border/60 p-2 flex items-center justify-between gap-1">
          <div className="flex-1 min-w-0">
            <ProfileMenu onOpenSettings={onOpenSettings} />
          </div>
          <Link
            href="/login"
            title={t.nav.login ?? "Sign In / Switch Account"}
            aria-label={t.nav.login ?? "Sign In / Switch Account"}
            className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground transition"
          >
            <LogIn className="size-4" />
          </Link>
        </div>
      </aside>
    </>
  );
}

/** Icon-only rail shown while the sidebar is hidden (desktop): every main entry stays reachable. */
function CollapsedRail({ onOpen, onNewChat, onOpenSearch, onOpenArtifacts, onOpenSkills }: Pick<SidebarProps, "onNewChat" | "onOpenSearch" | "onOpenArtifacts" | "onOpenSkills"> & { readonly onOpen: () => void }) {
  const { t } = useI18n();
  return (
    <aside aria-label="Sidebar" className="z-30 hidden h-dvh w-14 shrink-0 flex-col items-center gap-1 border-r border-border/60 py-3 glass-bar md:flex">
      <IconButton label={t.nav.toggleSidebar} onClick={onOpen}><PanelLeftOpen /></IconButton>
      <IconButton label={t.nav.newChat} onClick={onNewChat}><Plus /></IconButton>
      <IconButton label={t.nav.search} onClick={() => onOpenSearch?.()}><Search /></IconButton>
      <IconButton label={t.nav.projects} onClick={() => setOpenProject(PROJECTS_HOME)}><FolderClosed /></IconButton>
      {onOpenArtifacts ? <IconButton label={t.nav.artifacts} onClick={onOpenArtifacts}><Code2 /></IconButton> : null}
      {onOpenSkills ? <IconButton label={t.nav.skills ?? "Skills"} onClick={onOpenSkills}><Sparkles /></IconButton> : null}
      <PluginsButton iconOnly />
      <div className="mt-auto flex flex-col items-center gap-1 pt-2 border-t border-border/40 w-full">
        <Link
          href="/login"
          title={t.nav.login ?? "Sign In / Switch Account"}
          aria-label={t.nav.login ?? "Sign In / Switch Account"}
          className="flex size-9 shrink-0 items-center justify-center rounded-xl text-muted-foreground hover:bg-accent hover:text-foreground transition"
        >
          <LogIn className="size-4" />
        </Link>
      </div>
    </aside>
  );
}

/** Window-style top row: collapse, back/forward (browser history) and the Viper badge on the right. */
function TopBar({ onClose }: { readonly onClose: () => void }) {
  const { t } = useI18n();
  return (
    <div className="flex h-12 shrink-0 items-center gap-0.5 px-3">
      <IconButton label={t.nav.toggleSidebar} onClick={onClose}><PanelLeft /></IconButton>
      <IconButton label={t.nav.back} onClick={() => window.history.back()}><ChevronLeft /></IconButton>
      <IconButton label={t.nav.forward} onClick={() => window.history.forward()} className="text-muted-foreground/60"><ChevronRight /></IconButton>
      <span className="ml-auto flex items-center pl-2 pr-1">
        <ViperLogo size="xs" text={isProEdition() ? "Viper Pro" : "Ask Viper"} />
      </span>
    </div>
  );
}

function NavItem({ icon, label, onClick }: { readonly icon: React.ReactNode; readonly label: string; readonly onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={NAV_ITEM_CLASS}>
      {icon}
      <span>{label}</span>
    </button>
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
