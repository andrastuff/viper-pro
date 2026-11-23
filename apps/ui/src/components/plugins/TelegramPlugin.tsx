"use client";

import * as React from "react";
import { ExternalLink, Loader2, Pause, Play, Plus, Send, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmModal, Modal } from "@/components/ui/modal";
import { BusyLabel, StatusText, failureText, useStatus } from "@/components/settings/settings-ui";
import { looksLikeBotToken, telegramApi, type Pairing, type TelegramStatus } from "@/lib/plugins/telegram-api";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { telegramLabels, type TelegramLabels } from "./telegram-labels";

type Connected = Extract<TelegramStatus, { connected: true }>;

/** Telegram paper-plane mark (lucide has no brand icons). */
function TelegramIcon({ className }: { readonly className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={className} fill="currentColor">
      <path d="M21.9 4.3 18.6 19.9c-.2 1.1-.9 1.4-1.8.9l-5-3.7-2.4 2.3c-.3.3-.5.5-1 .5l.4-5.1 9.2-8.3c.4-.4-.1-.6-.6-.2L6 13.5 1.1 12c-1.1-.3-1.1-1.1.2-1.6L20.5 3c.9-.3 1.7.2 1.4 1.3Z" />
    </svg>
  );
}

/** Plugins → "Saluran chat" → Telegram: one card; the dialog is the connect wizard or the manage view. */
export function TelegramPlugin() {
  const { locale } = useI18n();
  const l = telegramLabels(locale);
  const [status, setStatus] = React.useState<TelegramStatus | null | "failed">(null);
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    void telegramApi.status().then((result) => { if (live) setStatus(result.ok ? result.data : "failed"); });
    return () => { live = false; };
  }, []);
  return (
    <div className="mt-6">
      <div className="mb-3">
        <div className="text-sm font-semibold">{l.group}</div>
        <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{l.groupDesc}</p>
      </div>
      {status === null ? <div className="h-16 animate-pulse rounded-2xl bg-muted/50" aria-label={l.loading} /> : null}
      {status === "failed" ? <p className="rounded-2xl border border-border p-4 text-sm text-muted-foreground">{l.failed}</p> : null}
      {status && status !== "failed" ? (
        <ul className="grid gap-2 sm:grid-cols-2">
          <li><TelegramCard status={status} l={l} onOpen={() => setOpen(true)} /></li>
        </ul>
      ) : null}
      {status && status !== "failed" ? (
        <Modal open={open} onClose={() => setOpen(false)} title={status.connected ? l.manageTitle : l.title}
          description={status.connected ? l.manageSubtitle : l.subtitle} closeLabel={l.close}
          className="max-h-[calc(100dvh-2rem)] max-w-lg overflow-y-auto">
          <TelegramWizard status={status} l={l} onChange={setStatus} />
        </Modal>
      ) : null}
    </div>
  );
}

function cardLine(status: TelegramStatus, l: TelegramLabels) {
  if (!status.connected) return status.enabled ? l.desc : l.disabled;
  if (status.state === "token_revoked" || status.state === "conflict") return l.states[status.state];
  if (status.paused) return `${l.paused} · @${status.bot.username}`;
  return status.chat ? l.connectedTo(status.bot.username) : l.notPaired;
}

function TelegramCard({ status, l, onOpen }: { readonly status: TelegramStatus; readonly l: TelegramLabels; readonly onOpen: () => void }) {
  const healthy = status.connected && status.chat !== null && !status.paused && status.state === "running";
  return (
    <button type="button" onClick={onOpen} disabled={!status.connected && !status.enabled} aria-label={`${l.name}: ${cardLine(status, l)}`}
      className="group flex w-full items-center gap-3 rounded-2xl border border-border/70 p-3 text-left transition-colors hover:border-input hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--brand-viper)]/15 disabled:opacity-60">
      <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400">
        <TelegramIcon className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{l.name}</span>
        <span className="block truncate text-xs text-muted-foreground">{cardLine(status, l)}</span>
      </span>
      <span aria-hidden className={cn("flex size-8 shrink-0 items-center justify-center rounded-full transition-colors",
        healthy ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground group-hover:bg-background group-hover:text-foreground")}>
        {status.connected ? <Settings2 className="size-4" /> : <Plus className="size-5" />}
      </span>
    </button>
  );
}

function TelegramWizard({ status, l, onChange }: { readonly status: TelegramStatus; readonly l: TelegramLabels; readonly onChange: (status: TelegramStatus) => void }) {
  if (!status.connected) return <ConnectSteps l={l} onChange={onChange} />;
  if (!status.chat) return <PairStep status={status} l={l} onChange={onChange} />;
  return <ManageView status={status} l={l} onChange={onChange} />;
}

function ConnectSteps({ l, onChange }: { readonly l: TelegramLabels; readonly onChange: (status: TelegramStatus) => void }) {
  const { t } = useI18n();
  const [token, setToken] = React.useState("");
  const [result, setResult] = useStatus();
  const busy = result.kind === "busy";
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!looksLikeBotToken(token)) return setResult({ kind: "error", text: l.tokenInvalid });
    setResult({ kind: "busy" });
    const saved = await telegramApi.connect(token);
    if (!saved.ok) return setResult({ kind: "error", text: failureText(saved, t.account) });
    setToken(""); setResult({ kind: "idle" }); onChange(saved.data);
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <div className="rounded-2xl border border-border/70 bg-muted/30 p-4">
        <ol className="grid gap-4">
          <li className="flex gap-3">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[var(--brand-viper)] text-xs font-semibold text-white">1</span>
            <div className="min-w-0 flex-1 text-sm">
              <div className="font-medium text-foreground">{l.step1}</div>
              <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{l.step1Desc}</p>
              <a href="https://t.me/BotFather" target="_blank" rel="noreferrer noopener" className="mt-2.5 inline-flex items-center gap-1.5 text-sm font-medium text-[var(--brand-viper)] hover:underline">
                {l.openBotFather}<ExternalLink className="size-3.5" />
              </a>
            </div>
          </li>
          <li className="flex gap-3">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[var(--brand-viper)] text-xs font-semibold text-white">2</span>
            <div className="min-w-0 flex-1 text-sm">
              <div className="font-medium text-foreground">{l.step2}</div>
              <form onSubmit={(event) => void save(event)} autoComplete="off" className="mt-2.5 grid gap-2.5">
                <div className="grid gap-1.5">
                  <label className="text-xs font-medium text-foreground/80" htmlFor="telegram-token">{l.tokenLabel}</label>
                  <input id="telegram-token" name="telegram_bot_token" type="password" autoComplete="new-password" spellCheck={false}
                    data-1p-ignore="true" data-lpignore="true" data-form-type="other" value={token} onChange={(event) => setToken(event.target.value)}
                    placeholder={l.tokenPlaceholder} className="h-10 rounded-xl border border-input bg-background px-3 font-mono text-sm text-foreground outline-none focus-visible:ring-4 focus-visible:ring-[var(--brand-viper)]/15" />
                </div>
                <p className="text-xs text-muted-foreground">{l.tokenHint}</p>
                <Button type="submit" size="sm" className="h-9 w-fit rounded-full px-5 text-xs font-medium" disabled={busy || token.trim() === ""}>
                  <BusyLabel busy={busy} idle={l.verify} working={l.verify} />
                </Button>
              </form>
            </div>
          </li>
          <li className="flex gap-3">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[var(--brand-viper)]/40 text-xs font-semibold text-white dark:bg-[var(--brand-viper)]/60">3</span>
            <div className="min-w-0 flex-1 text-sm">
              <div className="font-medium text-foreground/80">{l.step3}</div>
              <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{l.step3Desc}</p>
            </div>
          </li>
        </ol>
      </div>
      <StatusText status={result} />
    </div>
  );
}

/** Polls the status after the deep link was opened, until the chat is linked or the link expires. */
function usePairingWatch(pairing: Pairing | null, onChange: (status: TelegramStatus) => void) {
  // The code whose link expired; a new pairing has another code, so it is never "expired" from the start.
  const [expiredCode, setExpiredCode] = React.useState<string | null>(null);
  const expired = pairing !== null && expiredCode === pairing.code;
  React.useEffect(() => {
    if (!pairing) return;
    const until = Date.parse(pairing.expiresAt);
    const timer = window.setInterval(() => {
      if (Date.now() > until) { setExpiredCode(pairing.code); window.clearInterval(timer); return; }
      void telegramApi.status().then((result) => {
        if (result.ok && result.data.connected && result.data.chat) { window.clearInterval(timer); onChange(result.data); }
      });
    }, 2500);
    return () => window.clearInterval(timer);
  }, [pairing, onChange]);
  return expired;
}

function PairStep({ status, l, onChange }: { readonly status: Connected; readonly l: TelegramLabels; readonly onChange: (status: TelegramStatus) => void }) {
  const { t } = useI18n();
  const [pairing, setPairing] = React.useState<Pairing | null>(null);
  const [result, setResult] = useStatus();
  const expired = usePairingWatch(pairing, onChange);
  const link = async () => {
    const created = await telegramApi.pair();
    if (!created.ok) return setResult({ kind: "error", text: failureText(created, t.account) });
    setPairing(created.data);
    window.open(created.data.link, "_blank", "noopener");
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <div className="flex items-center justify-between gap-3 rounded-2xl border border-border/70 bg-muted/30 p-4">
        <div className="flex items-center gap-2.5">
          <span className="flex size-8 items-center justify-center rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400">
            <TelegramIcon className="size-4" />
          </span>
          <div>
            <div className="text-sm font-medium text-foreground">@{status.bot.username}</div>
            <p className="text-xs text-muted-foreground">{l.desc}</p>
          </div>
        </div>
        <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
          ✓ {l.states.running}
        </span>
      </div>
      <div className="rounded-2xl border border-border/70 bg-muted/30 p-4">
        <div className="flex gap-3">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[var(--brand-viper)] text-xs font-semibold text-white">3</span>
          <div className="min-w-0 flex-1 text-sm">
            <div className="font-medium text-foreground">{l.step3}</div>
            <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{l.step3Desc}</p>
            <div className="mt-4">
              {pairing && !expired ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-background px-3.5 py-2.5">
                  <span className="inline-flex items-center gap-2 text-xs font-medium text-foreground">
                    <Loader2 className="size-3.5 animate-spin text-[var(--brand-viper)]" />{l.waitingPair}
                  </span>
                  <a href={pairing.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-[var(--brand-viper)] hover:underline">
                    {l.openTelegram}<ExternalLink className="size-3" />
                  </a>
                </div>
              ) : (
                <Button type="button" className="h-10 rounded-full px-5 text-xs font-medium" onClick={() => void link()}>
                  <TelegramIcon className="size-4" />{pairing ? l.newLink : l.openTelegram}
                </Button>
              )}
            </div>
            {expired ? <p className="mt-2 text-xs text-destructive">{l.linkExpired}</p> : null}
          </div>
        </div>
      </div>
      <StatusText status={result} />
      <div className="flex justify-start">
        <DisconnectButton l={l} onChange={onChange} />
      </div>
    </div>
  );
}

function ManageView({ status, l, onChange }: { readonly status: Connected; readonly l: TelegramLabels; readonly onChange: (status: TelegramStatus) => void }) {
  const { t } = useI18n();
  const [result, setResult] = useStatus();
  const run = async (action: () => Promise<{ ok: true; data: TelegramStatus } | Parameters<typeof failureText>[0]>) => {
    const next = await action();
    if (!next.ok) return setResult({ kind: "error", text: failureText(next, t.account) });
    onChange(next.data);
  };
  const test = async () => {
    const sent = await telegramApi.test();
    setResult(sent.ok ? { kind: "ok", text: l.testSent } : { kind: "error", text: failureText(sent, t.account) });
  };
  const problem = status.state === "running" ? null : l.states[status.state];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex items-center justify-between gap-3 rounded-2xl border border-border/70 bg-muted/30 p-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400">
            <TelegramIcon className="size-4" />
          </span>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-foreground">@{status.bot.username}</div>
            <div className="truncate text-xs text-muted-foreground">{l.pairedAs(status.chat?.username ?? null)}</div>
          </div>
        </div>
        <div className={cn("shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium",
          status.paused ? "bg-amber-500/10 text-amber-700 dark:text-amber-400"
            : problem ? "bg-destructive/10 text-destructive"
            : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400")}>
          {status.paused ? l.paused : problem ?? l.states.running}
        </div>
      </div>
      <p className="text-xs leading-5 text-muted-foreground">{l.commands}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => void test()}><Send className="size-3.5" />{l.sendTest}</Button>
        {status.paused
          ? <Button type="button" variant="outline" size="sm" onClick={() => void run(telegramApi.resume)}><Play className="size-3.5" />{l.resume}</Button>
          : <Button type="button" variant="outline" size="sm" onClick={() => void run(telegramApi.pause)}><Pause className="size-3.5" />{l.pause}</Button>}
      </div>
      <StatusText status={result} />
      <div className="flex justify-start pt-1">
        <DisconnectButton l={l} onChange={onChange} />
      </div>
    </div>
  );
}

function DisconnectButton({ l, onChange }: { readonly l: TelegramLabels; readonly onChange: (status: TelegramStatus) => void }) {
  const [confirming, setConfirming] = React.useState(false);
  const disconnect = async () => { const next = await telegramApi.disconnect(); if (next.ok) onChange(next.data); };
  return (
    <>
      <Button type="button" variant="ghost" size="sm" className="w-fit text-muted-foreground hover:text-destructive" onClick={() => setConfirming(true)}>{l.disconnect}</Button>
      <ConfirmModal open={confirming} onClose={() => setConfirming(false)} onConfirm={() => void disconnect()} title={l.disconnect}
        description={l.disconnectDesc} confirmLabel={l.disconnect} cancelLabel={l.cancel} />
    </>
  );
}
