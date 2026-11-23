"use client";

import * as React from "react";
import { LogOut, Monitor, MonitorSmartphone, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmModal } from "@/components/ui/modal";
import { accountApi, type BrowserSession } from "@/lib/auth/account-api";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { BusyLabel, Pill, SettingsCard, StatusText, failureText, formatDate, useStatus } from "./settings-ui";

/** Signed-in browsers of this account; sign out one, or every other one at once. */
export function SessionsSection() {
  const { t } = useI18n();
  const l = t.account;
  const [sessions, setSessions] = React.useState<readonly BrowserSession[] | null>(null);
  const [confirming, setConfirming] = React.useState(false);
  const [status, setStatus] = useStatus();
  const reload = React.useCallback(() => accountApi.sessions().then((result) => setSessions(result.ok ? result.data.sessions : [])), []);
  React.useEffect(() => {
    let live = true;
    void accountApi.sessions().then((result) => { if (live) setSessions(result.ok ? result.data.sessions : []); });
    return () => { live = false; };
  }, []);
  const others = (sessions ?? []).filter((session) => !session.current).length;
  const revokeOthers = async () => {
    setStatus({ kind: "busy" });
    const result = await accountApi.revokeOtherSessions();
    setStatus(result.ok ? { kind: "ok", text: l.othersSignedOut(result.data.revoked) } : { kind: "error", text: failureText(result, l) });
    void reload();
  };
  const revoke = async (id: string) => {
    const result = await accountApi.revokeSession(id);
    if (!result.ok) setStatus({ kind: "error", text: failureText(result, l) });
    void reload();
  };
  return (
    <SettingsCard id="sessions" icon={<MonitorSmartphone />} title={l.sessionsTitle} description={l.sessionsDesc}
      footer={<><StatusText status={others === 0 && sessions !== null && status.kind === "idle" ? { kind: "ok", text: l.noOtherSessions } : status} />
        <Button type="button" variant="outline" size="sm" disabled={others === 0 || status.kind === "busy"} onClick={() => setConfirming(true)}
          className="text-destructive hover:bg-destructive/10 hover:text-destructive">
          <BusyLabel busy={status.kind === "busy"} idle={l.signOutOthers} working={l.saving} />
        </Button></>}>
      <SessionList sessions={sessions} onRevoke={(id) => void revoke(id)} />
      <ConfirmModal open={confirming} onClose={() => setConfirming(false)} onConfirm={() => void revokeOthers()}
        title={l.signOutOthers} description={l.sessionsDesc} confirmLabel={l.signOutSession} cancelLabel={l.cancel} />
    </SettingsCard>
  );
}

function SessionList({ sessions, onRevoke }: { readonly sessions: readonly BrowserSession[] | null; readonly onRevoke: (id: string) => void }) {
  const { t, locale } = useI18n();
  const l = t.account;
  if (sessions === null) return <div className="h-24 animate-pulse rounded-xl bg-muted/50" />;
  const ordered = [...sessions].sort((a, b) => Number(b.current) - Number(a.current));
  return (
    <ul className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/80">
      {ordered.map((session) => {
        const phone = /iOS|Android/.test(session.label ?? "");
        const Icon = phone ? Smartphone : Monitor;
        return (
          <li key={session.id} className={cn("flex items-center gap-3 px-4 py-3", session.current && "bg-[var(--brand-viper)]/[0.04]")}>
            <span aria-hidden className={cn("flex size-9 shrink-0 items-center justify-center rounded-xl",
              session.current ? "bg-[var(--brand-viper)]/10 text-[var(--brand-viper)]" : "bg-muted text-muted-foreground")}><Icon className="size-4" /></span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 truncate text-sm font-medium">
                {session.label ?? "Browser"}{session.current ? <Pill tone="good">{l.thisDevice}</Pill> : null}
              </div>
              <div className="truncate text-xs text-muted-foreground">
                {l.created} {formatDate(session.createdAt, locale)} · {l.lastUsed} {session.lastUsedAt ? formatDate(session.lastUsedAt, locale) : l.never}
              </div>
            </div>
            {session.current ? null : (
              <Button type="button" variant="ghost" size="sm" onClick={() => onRevoke(session.id)} className="text-muted-foreground hover:text-destructive">
                <LogOut />{l.signOutSession}
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
