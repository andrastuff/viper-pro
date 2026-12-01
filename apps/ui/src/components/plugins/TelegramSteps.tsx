"use client";

import * as React from "react";
import { ExternalLink, Loader2, Pause, Play, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmModal } from "@/components/ui/modal";
import { dangerGhostClass, Field, FormFooter, FormGroup, FormGroups, FormStatus, SecretInput } from "@/components/ui/form";
import { BusyLabel, failureText, useStatus } from "@/components/settings/settings-ui";
import { looksLikeBotToken, telegramApi, type Pairing, type TelegramStatus } from "@/lib/plugins/telegram-api";
import { useI18n } from "@/lib/i18n";
import type { TelegramLabels } from "./telegram-labels";
import { TelegramLogo } from "./BrandIcons";
import { ResultStatus } from "./ResultStatus";
import { PluginBadge, type PluginTone } from "./plugin-ui";

type Connected = Extract<TelegramStatus, { connected: true }>;
type OnChange = (status: TelegramStatus) => void;
type BadgeTone = "ok" | "warn" | "error" | "muted";

const BADGE_TONES: Record<BadgeTone, PluginTone> = { ok: "on", warn: "warn", error: "error", muted: "off" };

/** Small status badge, same look as the Email card badge. */
export function StatusBadge({ tone, children }: { readonly tone: BadgeTone; readonly children: React.ReactNode }) {
  return <PluginBadge tone={BADGE_TONES[tone]}>{children}</PluginBadge>;
}

export function telegramBadge(status: TelegramStatus, l: TelegramLabels): { readonly tone: BadgeTone; readonly text: string } {
  if (!status.connected) return { tone: "muted", text: l.notConnected };
  if (status.paused) return { tone: "warn", text: l.paused };
  if (status.state !== "running") return { tone: "error", text: l.problem };
  return { tone: "ok", text: l.states.running };
}

/** The dialog body: connect wizard, chat pairing, or the manage view. */
export function TelegramWizard({ status, l, onChange }: { readonly status: TelegramStatus; readonly l: TelegramLabels; readonly onChange: OnChange }) {
  if (!status.connected) return <ConnectSteps l={l} onChange={onChange} />;
  if (!status.chat) return <PairStep status={status} l={l} onChange={onChange} />;
  return <ManageView status={status} l={l} onChange={onChange} />;
}

function StepItem({ n, title, desc, children }: { readonly n: number; readonly title: string; readonly desc?: string; readonly children?: React.ReactNode }) {
  return (
    <li className="flex gap-2.5">
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold text-muted-foreground">{n}</span>
      <div className="min-w-0 text-[13px]">
        <div className="font-medium text-foreground">{title}</div>
        {desc ? <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{desc}</p> : null}
        {children}
      </div>
    </li>
  );
}

function ConnectSteps({ l, onChange }: { readonly l: TelegramLabels; readonly onChange: OnChange }) {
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
    <form onSubmit={(event) => void save(event)} autoComplete="off" className="space-y-5 pt-2">
      <FormGroups>
        <FormGroup>
          <ol className="space-y-3">
            <StepItem n={1} title={l.step1} desc={l.step1Desc}>
              <a href="https://t.me/BotFather" target="_blank" rel="noreferrer noopener" className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-[var(--brand-viper)] hover:underline">
                {l.openBotFather}<ExternalLink className="size-3" />
              </a>
            </StepItem>
            <StepItem n={2} title={l.step2} />
            <StepItem n={3} title={l.step3} desc={l.step3Desc} />
          </ol>
        </FormGroup>
        <FormGroup>
          <Field id="telegram-token" label={l.tokenLabel} hint={l.tokenHint}>
            <SecretInput id="telegram-token" token value={token} onChange={setToken} placeholder={l.tokenPlaceholder} />
          </Field>
        </FormGroup>
      </FormGroups>
      <ResultStatus status={result} />
      <FormFooter>
        <Button type="submit" size="sm" disabled={busy || token.trim() === ""}>
          <BusyLabel busy={busy} idle={l.verify} working={l.verify} />
        </Button>
      </FormFooter>
    </form>
  );
}

/** Polls the status after the deep link was opened, until the chat is linked or the link expires. */
function usePairingWatch(pairing: Pairing | null, onChange: OnChange) {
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

function BotRow({ username, detail, badge }: { readonly username: string; readonly detail: string; readonly badge: { readonly tone: BadgeTone; readonly text: string } }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-border/70 px-3 py-2.5">
      <div className="flex min-w-0 items-center gap-2.5">
        <TelegramLogo className="size-6 shrink-0" />
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-foreground">@{username}</div>
          <div className="truncate text-xs text-muted-foreground">{detail}</div>
        </div>
      </div>
      <StatusBadge tone={badge.tone}>{badge.text}</StatusBadge>
    </div>
  );
}

function PairStep({ status, l, onChange }: { readonly status: Connected; readonly l: TelegramLabels; readonly onChange: OnChange }) {
  const { t } = useI18n();
  const [pairing, setPairing] = React.useState<Pairing | null>(null);
  const [result, setResult] = useStatus();
  const expired = usePairingWatch(pairing, onChange);
  const waiting = pairing !== null && !expired;
  const link = async () => {
    const created = await telegramApi.pair();
    if (!created.ok) return setResult({ kind: "error", text: failureText(created, t.account) });
    setPairing(created.data);
    window.open(created.data.link, "_blank", "noopener");
  };
  return (
    <div className="space-y-5 pt-2">
      <FormGroups>
        <FormGroup><BotRow username={status.bot.username} detail={l.desc} badge={{ tone: "ok", text: l.states.running }} /></FormGroup>
        <FormGroup>
          <div className="text-[13px]">
            <div className="font-medium text-foreground">{l.step3}</div>
            <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{l.step3Desc}</p>
          </div>
          {waiting ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 px-3 py-2.5">
              <span className="inline-flex items-center gap-2 text-xs font-medium text-foreground">
                <Loader2 className="size-3.5 animate-spin text-[var(--brand-viper)]" />{l.waitingPair}
              </span>
              <a href={pairing.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-[var(--brand-viper)] hover:underline">
                {l.openTelegram}<ExternalLink className="size-3" />
              </a>
            </div>
          ) : null}
        </FormGroup>
      </FormGroups>
      {expired ? <FormStatus tone="error">{l.linkExpired}</FormStatus> : null}
      <ResultStatus status={result} />
      <FormFooter start={<DisconnectButton l={l} onChange={onChange} />}>
        {waiting ? null : (
          <Button type="button" size="sm" onClick={() => void link()}>
            <TelegramLogo className="size-4 shrink-0" />{pairing ? l.newLink : l.openTelegram}
          </Button>
        )}
      </FormFooter>
    </div>
  );
}

function ManageView({ status, l, onChange }: { readonly status: Connected; readonly l: TelegramLabels; readonly onChange: OnChange }) {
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
  const problem = status.state === "running" || status.paused ? null : l.states[status.state];
  return (
    <div className="space-y-5 pt-2">
      <FormGroup>
        <BotRow username={status.bot.username} detail={l.pairedAs(status.chat?.username ?? null)} badge={telegramBadge(status, l)} />
        <p className="text-xs leading-5 text-muted-foreground">{l.commands}</p>
      </FormGroup>
      {problem ? <FormStatus tone="error">{problem}</FormStatus> : null}
      <ResultStatus status={result} />
      <FormFooter start={<DisconnectButton l={l} onChange={onChange} />}>
        {status.paused
          ? <Button type="button" variant="outline" size="sm" onClick={() => void run(telegramApi.resume)}><Play className="size-3.5" />{l.resume}</Button>
          : <Button type="button" variant="outline" size="sm" onClick={() => void run(telegramApi.pause)}><Pause className="size-3.5" />{l.pause}</Button>}
        <Button type="button" size="sm" onClick={() => void test()}><Send className="size-3.5" />{l.sendTest}</Button>
      </FormFooter>
    </div>
  );
}

function DisconnectButton({ l, onChange }: { readonly l: TelegramLabels; readonly onChange: OnChange }) {
  const [confirming, setConfirming] = React.useState(false);
  const disconnect = async () => { const next = await telegramApi.disconnect(); if (next.ok) onChange(next.data); };
  return (
    <>
      <Button type="button" variant="ghost" size="sm" className={dangerGhostClass} onClick={() => setConfirming(true)}>{l.disconnect}</Button>
      <ConfirmModal open={confirming} onClose={() => setConfirming(false)} onConfirm={() => void disconnect()} title={l.disconnect}
        description={l.disconnectDesc} confirmLabel={l.disconnect} cancelLabel={l.cancel} />
    </>
  );
}
