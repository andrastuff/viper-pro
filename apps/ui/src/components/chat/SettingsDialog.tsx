"use client";

import * as React from "react";
import { Activity, Bot, Brain, ChevronRight, Cpu, Database, KeyRound, KeySquare, Puzzle, RefreshCw, SlidersHorizontal, UserRound, X } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { ViperIcon } from "@/components/ui/viper-icon";
import { ProfileSection, SecuritySection } from "@/components/settings/AccountSections";
import { DataSection, GeneralSection, HostModelSection, MemorySection } from "@/components/settings/AppSections";
import { PluginsSection } from "@/components/plugins/PluginsSection";
import { ModelSection } from "@/components/settings/ModelSection";
import { TokensSection } from "@/components/settings/TokensSection";
import { AgentTeamSection } from "@/components/settings/AgentTeamSection";
import { CustomAgents } from "@/components/settings/CustomAgents";
import { PersistentAgents } from "@/components/settings/PersistentAgents";
import { SessionsSection } from "@/components/settings/SessionsSection";
import { SelfCheckSection } from "@/components/settings/SelfCheckSection";
import { accountApi, type AccountView } from "@/lib/auth/account-api";
import { standaloneAuth } from "@/lib/auth/session";
import { isMultiModelEnabled } from "@/lib/edition";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { Avatar } from "./ProfileMenu";

type Tab = "profile" | "security" | "tokens" | "plugins" | "general" | "model" | "agents" | "data" | "memory" | "selfcheck";
interface NavItem { readonly id: Tab; readonly label: string; readonly icon: React.ReactNode }
interface NavGroup { readonly label: string | null; readonly items: readonly NavItem[] }
type AccountLoad = { readonly kind: "loading" } | { readonly kind: "failed" } | { readonly kind: "ready"; readonly view: AccountView };

/**
 * The one settings window: account (profile, security, API tokens) and app (appearance, AI model, data, memory).
 * Account groups only exist with Viper Pro's own accounts (STANDALONE_AUTH); other editions keep the app settings.
 */
export function SettingsDialog({ open, onClose, initialTab, agentId }: {
  readonly open: boolean; readonly onClose: () => void; readonly initialTab?: Tab; readonly agentId?: string;
}) {
  const { t } = useI18n();
  const standalone = standaloneAuth();
  const panelId = React.useId();
  const groups = useNavGroups(standalone);
  const [tab, setTab] = React.useState<Tab>(initialTab ?? groups[0]!.items[0]!.id);
  const [account, setAccount, reload] = useAccount(open && standalone);
  const group = groups.find((item) => item.items.some((entry) => entry.id === tab));
  const current = group?.items.find((item) => item.id === tab);
  return (
    <Modal open={open} onClose={onClose} title={t.account.title} closeLabel={t.nav.close} bare
      className="h-[min(780px,calc(100dvh-2rem))] max-w-5xl gap-0 overflow-hidden rounded-[20px] p-0 md:flex-row">
      <aside className="flex min-w-0 shrink-0 flex-col gap-2 border-b border-border bg-[var(--sidebar)] p-3 md:w-56 md:gap-4 md:border-r md:border-b-0 lg:w-60 lg:p-4">
        <div className="flex items-center gap-2.5 px-1">
          <span className="flex size-8 items-center justify-center">
            <ViperIcon size={30} />
          </span>
          <span className="text-base font-semibold tracking-tight">{t.account.title}</span>
          <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label={t.nav.close} className="ml-auto size-8 text-muted-foreground md:hidden"><X /></Button>
        </div>
        {account.kind === "ready" ? <AccountCard view={account.view} /> : null}
        <SettingsNav panelId={panelId} groups={groups} tab={tab} onSelect={setTab} />
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="hidden h-14 shrink-0 items-center justify-between border-b border-border/70 px-6 md:flex">
          <div className="flex items-center gap-1.5 text-sm">
            {group?.label ? <><span className="text-muted-foreground">{group.label}</span><ChevronRight className="size-3.5 text-muted-foreground/60" /></> : null}
            <span className="font-medium">{current?.label}</span>
          </div>
          <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label={t.nav.close} className="size-8 text-muted-foreground"><X /></Button>
        </div>
        <div key={tab} role="tabpanel" id={panelId} aria-labelledby={`${panelId}-${tab}`} className="min-h-0 flex-1 overflow-y-auto bg-background p-2 sm:p-4 lg:p-6">
          <div className="mx-auto max-w-2xl">
            <Panel tab={tab} account={account} setAccount={setAccount} reload={reload} agentId={agentId} />
          </div>
        </div>
      </div>
    </Modal>
  );
}

function useNavGroups(standalone: boolean): readonly NavGroup[] {
  const { t, locale } = useI18n();
  const l = t.account;
  const app: NavItem[] = [
    { id: "general", label: l.generalTitle, icon: <SlidersHorizontal /> },
    ...(standalone || isMultiModelEnabled() ? [{ id: "model" as const, label: l.navModel, icon: <Cpu /> }] : []),
    ...(standalone ? [{ id: "agents" as const, label: t.agentTeam.title, icon: <Bot /> }] : []),
    { id: "data", label: t.settings.data, icon: <Database /> },
    { id: "memory", label: t.memory.title, icon: <Brain /> },
    { id: "selfcheck", label: "Self-check", icon: <Activity /> },
  ];
  if (!standalone) return [{ label: null, items: app }];
  return [
    { label: l.groupAccount, items: [
      { id: "profile", label: l.navProfile, icon: <UserRound /> },
      { id: "security", label: l.navSecurity, icon: <KeyRound /> },
      { id: "tokens", label: l.navTokens, icon: <KeySquare /> },
      { id: "plugins", label: locale === "en" ? "Plugins" : "Plugin", icon: <Puzzle /> },
    ] },
    { label: l.groupApp, items: app },
  ];
}

/** Loads the Viper Pro account each time the window opens (fresh model/key status). */
function useAccount(enabled: boolean): [AccountLoad, (view: AccountView) => void, () => void] {
  const [load, setLoad] = React.useState<AccountLoad>({ kind: "loading" });
  const [version, setVersion] = React.useState(0);
  React.useEffect(() => {
    if (!enabled) return;
    let live = true;
    void accountApi.load().then((result) => { if (live) setLoad(result.ok ? { kind: "ready", view: result.data } : { kind: "failed" }); });
    return () => { live = false; };
  }, [enabled, version]);
  return [load, (view) => setLoad({ kind: "ready", view }), () => setVersion((value) => value + 1)];
}

function navigateTabs(event: React.KeyboardEvent<HTMLElement>) {
  const directions: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
  const keys = ["Home", "End"];
  if (!directions[event.key] && !keys.includes(event.key)) return;
  const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  const index = tabs.findIndex(button => button === event.target);
  if (index < 0) return;
  event.preventDefault();
  const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
    : (index + directions[event.key]! + tabs.length) % tabs.length;
  tabs[next]?.focus();
  tabs[next]?.click();
}

function SettingsNav({ panelId, groups, tab, onSelect }: {
  readonly panelId: string; readonly groups: readonly NavGroup[]; readonly tab: Tab; readonly onSelect: (tab: Tab) => void;
}) {
  const navRef = React.useRef<HTMLElement>(null);
  React.useLayoutEffect(() => {
    const selected = navRef.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    selected?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [tab]);
  React.useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const sync = () => nav.setAttribute("aria-orientation", getComputedStyle(nav).flexDirection === "column" ? "vertical" : "horizontal");
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, []);
  return (
    <nav ref={navRef} role="tablist" onKeyDown={navigateTabs} className="-mx-1 flex min-h-0 gap-1 overflow-x-auto p-1 md:flex-col md:gap-4 md:overflow-y-auto">
      {groups.map((group) => (
        <div key={group.label ?? "app"} className="flex shrink-0 gap-1 md:flex-col md:gap-0.5">
          {group.label ? <div className="hidden px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground md:block">{group.label}</div> : null}
          {group.items.map((item) => (
            <button key={item.id} id={`${panelId}-${item.id}`} type="button" role="tab" aria-controls={panelId} tabIndex={tab === item.id ? 0 : -1} aria-selected={tab === item.id} onClick={() => onSelect(item.id)}
              className={cn("flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-lg px-2.5 py-2 text-left text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4",
                tab === item.id ? "bg-brand-viper/10 font-semibold text-brand-viper" : "text-muted-foreground hover:bg-accent hover:text-foreground")}>
              {item.icon}{item.label}
            </button>
          ))}
        </div>
      ))}
    </nav>
  );
}

function AccountCard({ view }: { readonly view: AccountView }) {
  return (
    <div className="hidden min-w-0 items-center gap-2.5 border-b border-border px-1 pb-4 md:flex">
      <Avatar name={view.account.displayName} className="size-8 shrink-0 text-xs" />
      <div className="min-w-0">
        <div className="truncate text-sm font-semibold">{view.account.displayName}</div>
        <div className="truncate text-xs text-muted-foreground">{view.account.email}</div>
      </div>
    </div>
  );
}

function Panel({ tab, account, setAccount, reload, agentId }: {
  readonly tab: Tab; readonly account: AccountLoad; readonly setAccount: (view: AccountView) => void; readonly reload: () => void;
  readonly agentId?: string;
}) {
  switch (tab) {
    case "general": return <GeneralSection />;
    case "plugins": return <PluginsSection />;
    case "agents": return <div className="grid gap-5"><CustomAgents /><PersistentAgents initialAgentId={agentId} /><AgentTeamSection /></div>;
    case "data": return <DataSection />;
    case "memory": return <MemorySection />;
    case "selfcheck": return <SelfCheckSection />;
    case "security": return <div className="grid gap-5"><SecuritySection /><SessionsSection /></div>;
    case "tokens": return <TokensSection />;
    default: return <AccountPanel tab={tab} account={account} setAccount={setAccount} reload={reload} />;
  }
}

/** Tabs that need the account data: profile and model (model falls back to the .env picker without accounts). */
function AccountPanel({ tab, account, setAccount, reload }: {
  readonly tab: Tab; readonly account: AccountLoad; readonly setAccount: (view: AccountView) => void; readonly reload: () => void;
}) {
  const { t } = useI18n();
  if (!standaloneAuth()) return <HostModelSection />;
  if (account.kind === "loading") return <div aria-busy="true" className="h-64 animate-pulse rounded-2xl bg-muted/50" />;
  if (account.kind === "failed") {
    return (
      <div className="rounded-2xl border border-border bg-card p-6 text-center">
        <p className="text-sm text-muted-foreground">{t.account.accountUnavailable}</p>
        <Button type="button" variant="outline" size="sm" className="mt-4" onClick={reload}><RefreshCw />{t.account.retry}</Button>
      </div>
    );
  }
  const { view } = account;
  if (tab === "profile") return <ProfileSection view={view} onRenamed={(displayName) => setAccount({ ...view, account: { ...view.account, displayName } })} />;
  return <ModelSection model={view.model} onSaved={reload} canManageKeys={view.account.role === "owner"} />;
}
