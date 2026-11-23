"use client";

import * as React from "react";
import { Check, Copy, KeySquare, Plus, Trash2 } from "lucide-react";
import { Field } from "@/components/auth/AuthShell";
import { Button } from "@/components/ui/button";
import { ConfirmModal, Modal } from "@/components/ui/modal";
import { accountApi, type ApiToken } from "@/lib/auth/account-api";
import { useI18n } from "@/lib/i18n";
import { BusyLabel, SettingsCard, StatusText, failureText, formatDate, useStatus } from "./settings-ui";

/** API tokens for scripts and agents: list, create (shown once), revoke. Only a browser session may manage them. */
export function TokensSection() {
  const { t, locale } = useI18n();
  const l = t.account;
  const [tokens, setTokens] = React.useState<readonly ApiToken[] | null>(null);
  const [label, setLabel] = React.useState("");
  const [created, setCreated] = React.useState<string | null>(null);
  const [revoking, setRevoking] = React.useState<ApiToken | null>(null);
  const [status, setStatus] = useStatus();

  const reload = React.useCallback(async () => {
    const result = await accountApi.tokens();
    if (result.ok) setTokens(result.data.tokens);
    else { setTokens([]); setStatus({ kind: "error", text: failureText(result, l) }); }
  }, [l, setStatus]);
  React.useEffect(() => {
    let live = true;
    void accountApi.tokens().then((result) => { if (live) setTokens(result.ok ? result.data.tokens : []); });
    return () => { live = false; };
  }, []);

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    setStatus({ kind: "busy" });
    const result = await accountApi.createToken(label.trim());
    if (!result.ok) return setStatus({ kind: "error", text: failureText(result, l) });
    setStatus({ kind: "idle" });
    setLabel("");
    setCreated(result.data.token);
    void reload();
  };
  const revoke = async (token: ApiToken) => {
    const result = await accountApi.revokeToken(token.id);
    if (!result.ok) setStatus({ kind: "error", text: failureText(result, l) });
    void reload();
  };

  return (
    <SettingsCard id="tokens" icon={<KeySquare />} title={l.tokensTitle} description={l.tokensDesc}>
      <form onSubmit={create} className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="flex-1">
          <Field label={l.tokenLabel} hint={l.tokenLabelHint} value={label} maxLength={60} pattern="[\w .\-]{1,60}" onChange={(event) => setLabel(event.target.value)} />
        </div>
        <Button type="submit" className="h-11 rounded-xl sm:mt-[22px]" disabled={!label.trim() || status.kind === "busy"}>
          <BusyLabel busy={status.kind === "busy"} idle={l.createToken} working={l.saving} />{status.kind === "busy" ? null : <Plus />}
        </Button>
      </form>
      <div className="mt-2 min-h-5"><StatusText status={status} /></div>
      <TokenList tokens={tokens} locale={locale} onRevoke={setRevoking} />
      <NewTokenDialog token={created} onClose={() => setCreated(null)} />
      <ConfirmModal open={revoking !== null} onClose={() => setRevoking(null)} onConfirm={() => { if (revoking) void revoke(revoking); }}
        title={l.revokeTitle} description={`${revoking?.label ?? revoking?.id ?? ""} — ${l.revokeDesc}`} confirmLabel={l.revoke} cancelLabel={l.cancel} />
    </SettingsCard>
  );
}

function TokenList({ tokens, locale, onRevoke }: { readonly tokens: readonly ApiToken[] | null; readonly locale: string; readonly onRevoke: (token: ApiToken) => void }) {
  const { t } = useI18n();
  const l = t.account;
  if (tokens === null) return <div className="h-16 animate-pulse rounded-xl bg-muted/50" />;
  if (tokens.length === 0) return <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{l.noTokens}</p>;
  return (
    <ul className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/80">
      {tokens.map((token) => (
        <li key={token.id} className="flex items-center gap-3 px-4 py-3">
          <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"><KeySquare className="size-4" /></span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{token.label ?? "—"} <span className="font-mono text-xs font-normal text-muted-foreground">vpt_…{token.id.slice(0, 6)}</span></div>
            <div className="truncate text-xs text-muted-foreground">
              {l.created} {formatDate(token.createdAt, locale)} · {l.lastUsed} {token.lastUsedAt ? formatDate(token.lastUsedAt, locale) : l.never}
            </div>
          </div>
          <Button type="button" variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => onRevoke(token)}>
            <Trash2 />{l.revoke}
          </Button>
        </li>
      ))}
    </ul>
  );
}

/** The new token, shown exactly once (only its hash is stored). */
function NewTokenDialog({ token, onClose }: { readonly token: string | null; readonly onClose: () => void }) {
  const { t } = useI18n();
  const l = t.account;
  const [copied, setCopied] = React.useState(false);
  const copy = async () => {
    if (!token) return;
    try { await navigator.clipboard.writeText(token); setCopied(true); } catch { /* clipboard blocked: the user can select the text */ }
  };
  const close = () => { setCopied(false); onClose(); };
  return (
    <Modal open={token !== null} onClose={close} title={l.newTokenTitle} description={l.newTokenDesc} closeLabel={l.done} className="max-w-lg"
      footer={<Button type="button" size="sm" onClick={close} data-autofocus>{l.done}</Button>}>
      <div className="flex items-center gap-2 rounded-xl border border-border bg-muted/40 p-2 pl-3">
        <code className="min-w-0 flex-1 select-all break-all font-mono text-xs">{token}</code>
        <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>{copied ? <Check /> : <Copy />}{copied ? l.copied : l.copy}</Button>
      </div>
    </Modal>
  );
}
