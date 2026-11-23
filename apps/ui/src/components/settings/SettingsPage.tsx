"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, Cpu, Info, KeyRound, KeySquare, RefreshCw, UserRound } from "lucide-react";
import { Avatar } from "@/components/chat/ProfileMenu";
import { Button } from "@/components/ui/button";
import { ViperIcon } from "@/components/ui/viper-icon";
import { accountApi, type AccountView } from "@/lib/auth/account-api";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { AboutSection, ProfileSection, SecuritySection } from "./AccountSections";
import { ModelSection } from "./ModelSection";
import { TokensSection } from "./TokensSection";
import { Pill } from "./settings-ui";

type Load = { readonly kind: "loading" } | { readonly kind: "failed" } | { readonly kind: "ready"; readonly view: AccountView };

/** /settings (standalone Viper Pro): account hero, section nav, and one card per area. */
export function SettingsPage() {
  const { t } = useI18n();
  const l = t.account;
  const [load, setLoad] = React.useState<Load>({ kind: "loading" });
  const refresh = React.useCallback(() => accountApi.load().then((result) => setLoad(loaded(result))), []);
  React.useEffect(() => {
    let live = true;
    void accountApi.load().then((result) => { if (live) setLoad(loaded(result)); });
    return () => { live = false; };
  }, []);

  return (
    <div className="relative min-h-dvh bg-gradient-to-b from-background via-background to-muted/30 text-foreground">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-32 mx-auto h-72 max-w-3xl rounded-full bg-[var(--brand-viper)]/10 blur-3xl dark:bg-[var(--brand-viper)]/15" />
      <header className="sticky top-0 z-20 border-b border-border/60 bg-background/75 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-3 px-4">
          <Link href="/chat" className="inline-flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
            <ArrowLeft className="size-4" />{l.backToChat}
          </Link>
          <span className="inline-flex items-center gap-2 text-sm font-medium">
            <span className="flex size-6 items-center justify-center rounded-md bg-[var(--brand-viper)] text-white"><ViperIcon size={12} /></span>Viper Pro
          </span>
        </div>
      </header>
      <div className="relative mx-auto max-w-5xl px-4 pb-16 pt-8">
        {load.kind === "ready" ? <Ready view={load.view} setView={(view) => setLoad({ kind: "ready", view })} refresh={refresh} />
          : load.kind === "failed" ? <Failed onRetry={() => { setLoad({ kind: "loading" }); void refresh(); }} />
          : <Skeleton label={l.loading} />}
      </div>
    </div>
  );
}

/** A signed-out (or expired) session goes to sign-in and comes back here. */
function loaded(result: Awaited<ReturnType<typeof accountApi.load>>): Load {
  if (result.ok) return { kind: "ready", view: result.data };
  if (result.code === "AUTHENTICATION_REQUIRED" || result.code === "HTTP_401") window.location.assign(new URL("/login?next=%2Fsettings", window.location.origin).toString());
  return { kind: result.code === "AUTHENTICATION_REQUIRED" || result.code === "HTTP_401" ? "loading" : "failed" };
}

function Ready({ view, setView, refresh }: { readonly view: AccountView; readonly setView: (view: AccountView) => void; readonly refresh: () => Promise<void> }) {
  const { t } = useI18n();
  const l = t.account;
  const nav = [
    { id: "profile", label: l.navProfile, icon: <UserRound /> },
    { id: "security", label: l.navSecurity, icon: <KeyRound /> },
    { id: "model", label: l.navModel, icon: <Cpu /> },
    { id: "tokens", label: l.navTokens, icon: <KeySquare /> },
    { id: "about", label: l.navAbout, icon: <Info /> },
  ];
  const active = useActiveSection(nav.map((item) => item.id));
  return (
    <>
      <Hero view={view} />
      <div className="mt-8 grid gap-8 lg:grid-cols-[200px_1fr]">
        <nav aria-label={l.title} className="lg:sticky lg:top-24 lg:self-start">
          <ul className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
            {nav.map((item) => (
              <li key={item.id}>
                <a href={`#${item.id}`} aria-current={active === item.id ? "true" : undefined}
                  className={cn("flex items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm transition-colors [&_svg]:size-4",
                    active === item.id ? "bg-[var(--brand-viper)]/10 font-medium text-[var(--brand-viper)]" : "text-muted-foreground hover:bg-accent hover:text-foreground")}>
                  {item.icon}{item.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="grid min-w-0 gap-6">
          <ProfileSection view={view} onRenamed={(displayName) => setView({ ...view, account: { ...view.account, displayName } })} />
          <SecuritySection />
          <ModelSection key={`${view.model.current.provider}:${view.model.current.model}`} model={view.model} onSaved={() => void refresh()} />
          <TokensSection />
          <AboutSection view={view} />
        </div>
      </div>
    </>
  );
}

function Hero({ view }: { readonly view: AccountView }) {
  const { t } = useI18n();
  const l = t.account;
  return (
    <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-center gap-4">
        <Avatar name={view.account.displayName} className="size-14 text-lg shadow-lg shadow-[var(--brand-viper)]/25 ring-4 ring-background" />
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-bold tracking-tight">{view.account.displayName || l.title}</h1>
          <p className="truncate text-sm text-muted-foreground">{view.account.email}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Pill tone="good">{l.roleOwner}</Pill>
        <Pill tone={view.model.configured ? "good" : "warn"}>{view.model.current.model}</Pill>
      </div>
    </div>
  );
}

/** The section nearest the top of the viewport, for the nav highlight. */
function useActiveSection(ids: readonly string[]): string {
  const [active, setActive] = React.useState(ids[0] ?? "");
  const key = ids.join(",");
  React.useEffect(() => {
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (visible) setActive(visible.target.id);
    }, { rootMargin: "-20% 0px -60% 0px" });
    for (const id of key.split(",")) { const element = document.getElementById(id); if (element) observer.observe(element); }
    return () => observer.disconnect();
  }, [key]);
  return active;
}

function Skeleton({ label }: { readonly label: string }) {
  return (
    <div aria-busy="true" aria-label={label} className="grid gap-6">
      <div className="h-16 w-72 animate-pulse rounded-2xl bg-muted/60" />
      {[0, 1, 2].map((index) => <div key={index} className="h-48 animate-pulse rounded-2xl bg-muted/50" />)}
    </div>
  );
}

function Failed({ onRetry }: { readonly onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div className="mx-auto mt-16 max-w-sm rounded-2xl border border-border bg-card p-6 text-center shadow-sm">
      <p className="text-sm text-muted-foreground">{t.account.loadFailed}</p>
      <Button type="button" variant="outline" size="sm" className="mt-4" onClick={onRetry}><RefreshCw />{t.account.retry}</Button>
    </div>
  );
}
