"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { Bot, Check, Cloud, FileCog, Loader2, ShieldCheck, UserRoundCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { accountApi } from "@/lib/auth/account-api";
import { signOut } from "@/lib/auth/pro-auth";
import { standaloneAuth } from "@/lib/auth/session";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const ICONS = [UserRoundCheck, FileCog, ShieldCheck, Cloud] as const;

/**
 * Standalone Viper Pro: an owner who has not accepted the current risk acknowledgement (older install, or a new terms
 * version) sees this before using the chat. It cannot be dismissed; the only ways out are agreeing or signing out.
 */
export function RiskAcknowledgementGate() {
  const [version, setVersion] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!standaloneAuth()) return;
    let live = true;
    void accountApi.load().then((result) => { if (live && result.ok && !result.data.terms.accepted) setVersion(result.data.terms.version); });
    return () => { live = false; };
  }, []);
  return version ? <RiskAcknowledgement version={version} onAccepted={() => setVersion(null)} /> : null;
}

export function RiskAcknowledgement({ version, onAccepted }: { readonly version: string; readonly onAccepted: () => void }) {
  const { t } = useI18n();
  const l = t.account;
  const [agreed, setAgreed] = React.useState(false);
  const [state, setState] = React.useState<"idle" | "busy" | "error">("idle");
  const titleId = React.useId();
  const accept = async () => {
    setState("busy");
    const result = await accountApi.acceptTerms(version);
    if (result.ok) onAccepted(); else setState("error");
  };
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto bg-black/55 p-4 backdrop-blur-sm animate-in fade-in-0 duration-200">
      <div role="dialog" aria-modal="true" aria-labelledby={titleId}
        className="relative w-full max-w-lg overflow-hidden rounded-3xl border border-border/70 bg-card text-card-foreground shadow-2xl shadow-black/30 animate-in zoom-in-95 duration-200">
        <Header titleId={titleId} />
        <div className="space-y-5 px-6 pb-6 pt-5 sm:px-8">
          <p className="text-sm leading-6 text-muted-foreground">{l.riskDesc}</p>
          <ul className="grid gap-2.5 sm:grid-cols-2">
            {l.riskItems.map((item, index) => {
              const Icon = ICONS[index] ?? Bot;
              return (
                <li key={item.title} className="rounded-2xl border border-border/70 bg-muted/30 p-3.5">
                  <span aria-hidden className="mb-2 flex size-8 items-center justify-center rounded-xl bg-[var(--brand-viper)]/10 text-[var(--brand-viper)]"><Icon className="size-4" /></span>
                  <div className="text-sm font-semibold">{item.title}</div>
                  <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{item.text}</p>
                </li>
              );
            })}
          </ul>
          <AgreeBox checked={agreed} onChange={setAgreed} label={l.riskAccept} />
          {state === "error" ? <p role="alert" className="text-sm text-destructive">{l.genericError}</p> : null}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-xs text-muted-foreground">{l.riskVersion(version)}</span>
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={() => void signOut().then(() => window.location.assign(new URL("/login", window.location.origin).toString()))}>{l.riskLater}</Button>
              <Button type="button" disabled={!agreed || state === "busy"} onClick={() => void accept()}
                className="bg-[var(--brand-viper)] text-white shadow-md shadow-[var(--brand-viper)]/25 hover:bg-[var(--brand-viper)]/90">
                {state === "busy" ? <Loader2 className="animate-spin" /> : <Check />}{l.riskContinue}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Header({ titleId }: { readonly titleId: string }) {
  const { t } = useI18n();
  return (
    <div className="relative overflow-hidden bg-gradient-to-br from-[var(--brand-viper)] via-[var(--brand-viper)]/90 to-[var(--brand-viper)]/70 px-6 pb-6 pt-7 text-white sm:px-8">
      <div aria-hidden className="absolute -right-10 -top-12 size-44 rounded-full bg-white/10 blur-2xl" />
      <div aria-hidden className="absolute -bottom-16 left-10 size-40 rounded-full bg-black/10 blur-2xl" />
      <div className="relative flex items-center gap-4">
        <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/25 backdrop-blur"><ShieldCheck className="size-6" /></span>
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/75">{t.account.riskEyebrow}</div>
          <h2 id={titleId} className="text-xl font-bold leading-tight tracking-tight">{t.account.riskTitle}</h2>
        </div>
      </div>
    </div>
  );
}

function AgreeBox({ checked, onChange, label }: { readonly checked: boolean; readonly onChange: (value: boolean) => void; readonly label: string }) {
  return (
    <label className={cn("flex cursor-pointer items-start gap-3 rounded-2xl border p-3.5 text-sm transition-colors",
      checked ? "border-[var(--brand-viper)]/60 bg-[var(--brand-viper)]/[0.06]" : "border-border hover:bg-muted/40")}>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} data-autofocus
        className="mt-0.5 size-4 shrink-0 cursor-pointer accent-[var(--brand-viper)]" />
      <span className="font-medium leading-5">{label}</span>
    </label>
  );
}
