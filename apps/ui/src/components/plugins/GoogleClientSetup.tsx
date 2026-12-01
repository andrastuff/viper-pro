"use client";

import * as React from "react";
import { Check, Copy, ExternalLink, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, fieldClass, FormGroup, FormGroups, SecretInput, TextInput } from "@/components/ui/form";
import { BusyLabel, failureText, useStatus } from "@/components/settings/settings-ui";
import { googleApi, type GoogleStatus } from "@/lib/plugins/google-api";
import { useI18n } from "@/lib/i18n";
import { pluginLabels, type PluginLabels } from "./plugin-labels";
import { ResultStatus } from "./ResultStatus";

const CONSOLE_URL = "https://console.cloud.google.com/auth/clients";
type ClientInput = Parameters<typeof googleApi.saveClient>[0];
type Manual = { clientId: string; clientSecret: string; type: "desktop" | "web" };

/** First step for Google: the owner's own OAuth client, from the downloaded JSON or pasted ID + secret. */
export function GoogleClientSetup({ callbackPath, onSaved }: { readonly callbackPath: string; readonly onSaved: (status: GoogleStatus) => void }) {
  const { t, locale } = useI18n();
  const l = pluginLabels(locale);
  const [status, setStatus] = useStatus();
  const save = async (input: ClientInput) => {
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
  return (
    <div className="space-y-5 pt-2">
      <FormGroups>
        <FormGroup><Steps l={l} /></FormGroup>
        <FormGroup>
          <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-border px-3 py-4 text-[13px] font-medium transition-colors hover:border-[var(--brand-viper)]/60 hover:bg-[var(--brand-viper)]/[0.04]">
            <Upload className="size-4 text-[var(--brand-viper)]" />{l.uploadJson}
            <input type="file" accept="application/json,.json" className="sr-only" onChange={(event) => void upload(event)} />
          </label>
          <details className="group">
            <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">{l.orPaste}</summary>
            <ManualForm l={l} busy={status.kind === "busy"} onSave={(input) => void save(input)} />
          </details>
        </FormGroup>
        <FormGroup>
          <RedirectHint uri={typeof window === "undefined" ? callbackPath : `${window.location.origin}${callbackPath}`} />
        </FormGroup>
      </FormGroups>
      <ResultStatus status={status} />
    </div>
  );
}

function ManualForm({ l, busy, onSave }: { readonly l: PluginLabels; readonly busy: boolean; readonly onSave: (input: ClientInput) => void }) {
  const [manual, setManual] = React.useState<Manual>({ clientId: "", clientSecret: "", type: "desktop" });
  const ready = manual.clientId.trim().length > 20 && manual.clientSecret.trim().length > 8;
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    onSave({ ...manual, clientId: manual.clientId.trim(), clientSecret: manual.clientSecret.trim() });
  };
  return (
    <form onSubmit={submit} autoComplete="off" className="mt-4 space-y-4">
      <Field id="google-client-id" label={l.clientId}>
        <TextInput id="google-client-id" name="google_client_id" value={manual.clientId} autoComplete="off" spellCheck={false}
          data-1p-ignore="true" data-lpignore="true" data-form-type="other" onChange={(event) => setManual({ ...manual, clientId: event.target.value })} />
      </Field>
      <Field id="google-client-secret" label={l.clientSecret}>
        <SecretInput id="google-client-secret" token value={manual.clientSecret} onChange={(clientSecret) => setManual({ ...manual, clientSecret })} />
      </Field>
      <Field id="google-client-type" label={l.clientType}>
        <select id="google-client-type" className={fieldClass} value={manual.type} onChange={(event) => setManual({ ...manual, type: event.target.value as Manual["type"] })}>
          <option value="desktop">{l.desktop}</option><option value="web">{l.web}</option>
        </select>
      </Field>
      <div className="flex justify-end">
        <Button type="submit" size="sm" disabled={!ready || busy}>
          <BusyLabel busy={busy} idle={l.saveClient} working={l.saving} />
        </Button>
      </div>
    </form>
  );
}

function Steps({ l }: { readonly l: PluginLabels }) {
  return (
    <>
      <ol className="space-y-3">
        {l.steps.map(([title, text], index) => (
          <li key={title} className="flex gap-2.5">
            <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold text-muted-foreground">{index + 1}</span>
            <div className="min-w-0 text-[13px]"><div className="font-medium text-foreground">{title}</div><p className="mt-0.5 text-xs leading-5 text-muted-foreground">{text}</p></div>
          </li>
        ))}
      </ol>
      <a href={CONSOLE_URL} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-xs font-medium text-[var(--brand-viper)] hover:underline">
        {l.openConsole}<ExternalLink className="size-3" />
      </a>
    </>
  );
}

function RedirectHint({ uri }: { readonly uri: string }) {
  const { locale } = useI18n();
  const l = pluginLabels(locale);
  const [copied, setCopied] = React.useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(uri); setCopied(true); } catch { /* select manually */ } };
  return (
    <div className="min-w-0">
      <p className="mb-1.5 text-xs text-muted-foreground">{l.redirectHint}</p>
      <div className="flex h-9 items-center gap-2 rounded-lg border border-border bg-muted/40 pl-3 pr-1">
        <code className="min-w-0 flex-1 select-all truncate font-mono text-xs">{uri}</code>
        <Button type="button" variant="ghost" size="sm" className="h-7" onClick={() => void copy()}>{copied ? <Check /> : <Copy />}{copied ? l.copied : l.copy}</Button>
      </div>
    </div>
  );
}
