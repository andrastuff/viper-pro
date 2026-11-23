"use client";

import * as React from "react";
import { Check, Copy, ExternalLink, FileJson, Upload } from "lucide-react";
import { Field } from "@/components/auth/AuthShell";
import { Button } from "@/components/ui/button";
import { BusyLabel, StatusText, failureText, selectClass, useStatus } from "@/components/settings/settings-ui";
import { googleApi, type GoogleStatus } from "@/lib/plugins/google-api";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { pluginLabels } from "./plugin-labels";

const CONSOLE_URL = "https://console.cloud.google.com/auth/clients";

/** First step for Google: the owner's own OAuth client, from the downloaded JSON or pasted ID + secret. */
export function GoogleClientSetup({ callbackPath, onSaved }: { readonly callbackPath: string; readonly onSaved: (status: GoogleStatus) => void }) {
  const { t, locale } = useI18n();
  const l = pluginLabels(locale);
  const [manual, setManual] = React.useState({ clientId: "", clientSecret: "", type: "desktop" as "desktop" | "web" });
  const [status, setStatus] = useStatus();
  const save = async (input: Parameters<typeof googleApi.saveClient>[0]) => {
    setStatus({ kind: "busy" });
    const result = await googleApi.saveClient(input);
    if (!result.ok) return setStatus({ kind: "error", text: failureText(result, t.account) });
    setStatus({ kind: "ok", text: l.clientSaved });
    onSaved(result.data);
  };
  const upload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) await save({ json: await file.text() });
  };
  const ready = manual.clientId.trim().length > 20 && manual.clientSecret.trim().length > 8;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <Steps />
      <label className={cn("flex cursor-pointer items-center justify-center gap-2.5 rounded-2xl border-2 border-dashed border-border p-5 text-sm font-medium transition-colors",
        "hover:border-[var(--brand-viper)]/60 hover:bg-[var(--brand-viper)]/[0.04]")}>
        <Upload className="size-4 text-[var(--brand-viper)]" />{l.uploadJson}
        <input type="file" accept="application/json,.json" className="sr-only" onChange={(event) => void upload(event)} />
      </label>
      <details className="group rounded-xl border border-border/70 px-4 py-3">
        <summary className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground"><FileJson className="size-4" />{l.orPaste}</summary>
        <form onSubmit={(e) => { e.preventDefault(); void save({ ...manual, clientId: manual.clientId.trim(), clientSecret: manual.clientSecret.trim() }); }} autoComplete="off" className="mt-4 grid gap-3">
          <Field label={l.clientId} name="google_client_id" value={manual.clientId} autoComplete="off" spellCheck={false} data-1p-ignore="true" data-lpignore="true" data-form-type="other" onChange={(event) => setManual({ ...manual, clientId: event.target.value })} />
          <Field label={l.clientSecret} name="google_client_secret" type="password" autoComplete="new-password" spellCheck={false} data-1p-ignore="true" data-lpignore="true" data-form-type="other" value={manual.clientSecret} onChange={(event) => setManual({ ...manual, clientSecret: event.target.value })}
            reveal={{ show: t.auth.showPassword, hide: t.auth.hidePassword }} />
          <label className="grid gap-1.5 text-xs font-medium text-foreground/80">{l.clientType}
            <select className={selectClass} value={manual.type} onChange={(event) => setManual({ ...manual, type: event.target.value as "desktop" | "web" })}>
              <option value="desktop">{l.desktop}</option><option value="web">{l.web}</option>
            </select>
          </label>
          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={!ready || status.kind === "busy"}>
              <BusyLabel busy={status.kind === "busy"} idle={l.saveClient} working={l.saving} />
            </Button>
          </div>
        </form>
      </details>
      <RedirectHint uri={typeof window === "undefined" ? callbackPath : `${window.location.origin}${callbackPath}`} />
      <StatusText status={status} />
    </div>
  );
}

function Steps() {
  const { locale } = useI18n();
  const l = pluginLabels(locale);
  return (
    <div className="rounded-2xl border border-border/70 bg-muted/30 p-4">
      <ol className="grid gap-3">
        {l.steps.map(([title, text], index) => (
          <li key={title} className="flex gap-3">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[var(--brand-viper)] text-xs font-semibold text-white">{index + 1}</span>
            <div className="min-w-0 text-sm"><div className="font-medium">{title}</div><p className="mt-0.5 text-xs leading-5 text-muted-foreground">{text}</p></div>
          </li>
        ))}
      </ol>
      <a href={CONSOLE_URL} target="_blank" rel="noreferrer noopener" className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-[var(--brand-viper)] hover:underline">
        {l.openConsole}<ExternalLink className="size-3.5" />
      </a>
    </div>
  );
}

function RedirectHint({ uri }: { readonly uri: string }) {
  const { locale } = useI18n();
  const l = pluginLabels(locale);
  const [copied, setCopied] = React.useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(uri); setCopied(true); } catch { /* select manually */ } };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
      <p className="text-xs text-muted-foreground">{l.redirectHint}</p>
      <div className="flex items-center gap-2 rounded-xl border border-border bg-muted/40 p-1.5 pl-3">
        <code className="min-w-0 flex-1 select-all truncate font-mono text-xs">{uri}</code>
        <Button type="button" variant="ghost" size="sm" onClick={() => void copy()}>{copied ? <Check /> : <Copy />}{copied ? l.copied : l.copy}</Button>
      </div>
    </div>
  );
}
