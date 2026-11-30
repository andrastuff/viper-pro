"use client";

import * as React from "react";
import { Activity, Bot, Brain, ChevronRight, Cpu, Database, Info, KeyRound, KeySquare, Puzzle, RefreshCw, SlidersHorizontal, UserRound, X } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { ViperIcon } from "@/components/ui/viper-icon";
import { AboutSection, ProfileSection, SecuritySection } from "@/components/settings/AccountSections";
import { DataSection, GeneralSection, HostModelSection, MemorySection } from "@/components/settings/AppSections";
import { PluginsSection } from "@/components/plugins/PluginsSection";
import { ModelSection } from "@/components/settings/ModelSection";
import { TokensSection } from "@/components/settings/TokensSection";
import { AgentTeamSection } from "@/components/settings/AgentTeamSection";
import { PersistentAgents } from "@/components/settings/PersistentAgents";
import { SessionsSection } from "@/components/settings/SessionsSection";
import { SelfCheckSection } from "@/components/settings/SelfCheckSection";
import { accountApi, type AccountView } from "@/lib/auth/account-api";
import { standaloneAuth } from "@/lib/auth/session";
import { isMultiModelEnabled } from "@/lib/edition";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { Avatar } from "./ProfileMenu";

type Tab = "profile" | "security" | "tokens" | "plugins" | "general" | "model" | "agents" | "data" | "memory" | "selfcheck" | "about";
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
  const groups = useNavGroups(standalone);
  const [tab, setTab] = React.useState<Tab>(initialTab ?? groups[0]!.items[0]!.id);
  const [account, setAccount, reload] = useAccount(open && standalone);
  const group = groups.find((item) => item.items.some((entry) => entry.id === tab));
  const current = group?.items.find((item) => item.id === tab);
  return (
    <Modal open={open} onClose={onClose} title={t.account.title} closeLabel={t.nav.close} bare
      className="h-[min(780px,calc(100dvh-2rem))] max-w-5xl gap-0 overflow-hidden p-0 sm:flex-row">
      <aside className="flex shrink-0 flex-col gap-4 border-b border-border/70 bg-muted/40 p-3 sm:w-64 sm:border-b-0 sm:border-r sm:p-4">
        <div className="flex items-center gap-2.5 px-1">
          <span className="flex size-8 items-center justify-center rounded-xl bg-gradient-to-tr from-[var(--brand-viper)] to-[var(--brand-viper)]/75 text-white shadow-md shadow-[var(--brand-viper)]/25">
            <ViperIcon size={15} />
          </span>
          <span className="text-base font-semibold tracking-tight">{t.account.title}</span>
          <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label={t.nav.close} className="ml-auto size-8 text-muted-foreground sm:hidden"><X /></Button>
        </div>
        {account.kind === "ready" ? <AccountCard view={account.view} /> : null}
        <SettingsNav groups={groups} tab={tab} onSelect={setTab} />
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="hidden h-14 shrink-0 items-center justify-between border-b border-border/70 px-6 sm:flex">
          <div className="flex items-center gap-1.5 text-sm">
            {group?.label ? <><span className="text-muted-foreground">{group.label}</span><ChevronRight className="size-3.5 text-muted-foreground/60" /></> : null}
            <span className="font-medium">{current?.label}</span>
          </div>
          <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label={t.nav.close} className="size-8 text-muted-foreground"><X /></Button>
        </div>
        <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto bg-gradient-to-b from-background to-muted/20 p-4 sm:p-6">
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
    { label: l.groupApp, items: [...app, { id: "about", label: l.navAbout, icon: <Info /> }] },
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

function SettingsNav({ groups, tab, onSelect }: { readonly groups: readonly NavGroup[]; readonly tab: Tab; readonly onSelect: (tab: Tab) => void }) {
  return (
    <nav role="tablist" aria-orientation="vertical" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 sm:mx-0 sm:flex-col sm:gap-5 sm:overflow-y-auto sm:px-0 sm:pb-0">
      {groups.map((group) => (
        <div key={group.label ?? "app"} className="flex gap-1 sm:flex-col sm:gap-0.5">
          {group.label ? <div className="hidden px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground/70 sm:block">{group.label}</div> : null}
          {group.items.map((item) => (
            <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} onClick={() => onSelect(item.id)}
              className={cn("flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-lg px-2.5 py-2 text-left text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4",
                tab === item.id ? "bg-background font-medium text-foreground shadow-sm ring-1 ring-border/70 [&_svg]:text-[var(--brand-viper)]" : "text-muted-foreground hover:bg-background/60 hover:text-foreground")}>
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
    <div className="hidden items-center gap-3 rounded-xl border border-border/70 bg-background/70 p-3 shadow-sm sm:flex">
      <Avatar name={view.account.displayName} className="size-10 text-sm" />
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
    case "agents": return <div className="grid gap-5"><PersistentAgents initialAgentId={agentId} /><AgentTeamSection /></div>;
    case "data": return <DataSection />;
    case "memory": return <MemorySection />;
    case "selfcheck": return <SelfCheckSection />;
    case "security": return <div className="grid gap-5"><SecuritySection /><SessionsSection /></div>;
    case "tokens": return <TokensSection />;
    default: return <AccountPanel tab={tab} account={account} setAccount={setAccount} reload={reload} />;
  }
}

/** Tabs that need the account data: profile, model, about (model falls back to the .env picker without accounts). */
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
  if (tab === "model") return <ModelSection model={view.model} onSaved={reload} canManageKeys={view.account.role === "owner"} />;
  return <AboutSection view={view} />;
}
