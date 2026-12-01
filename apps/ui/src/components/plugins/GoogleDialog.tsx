"use client";

import * as React from "react";
import { ExternalLink, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmModal, Modal } from "@/components/ui/modal";
import { dangerGhostClass, Field, FormFooter, FormGroup, FormGroups, TextArea } from "@/components/ui/form";
import { BusyLabel, failureText, useStatus } from "@/components/settings/settings-ui";
import { consentPopup, googleApi, GOOGLE_SERVICES, type GoogleService, type GoogleStatus } from "@/lib/plugins/google-api";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { GoogleClientSetup } from "./GoogleClientSetup";
import { pluginLabels, SERVICE_ICONS, type PluginLabels } from "./plugin-labels";
import { ResultStatus } from "./ResultStatus";

type Phase = { readonly kind: "pick" } | { readonly kind: "waiting"; readonly cancel: () => void } | { readonly kind: "paste"; readonly authUrl: string };
type OnChange = (status: GoogleStatus) => void;

/** Google plugin window: own OAuth client first (once), then choose services and connect (popup consent). */
export function GoogleDialog({ open, status, onClose, onChange }: {
  readonly open: boolean; readonly status: GoogleStatus; readonly onClose: () => void; readonly onChange: OnChange;
}) {
  const { locale } = useI18n();
  const l = pluginLabels(locale);
  const configured = status.client.configured;
  return (
    <Modal open={open} onClose={onClose} title={configured ? l.pickTitle : l.setupTitle} description={configured ? l.pickDesc : l.setupDesc}
      closeLabel={l.cancel} className="max-h-[calc(100dvh-2rem)] max-w-md overflow-y-auto">
      {configured ? <ServicePicker status={status} onChange={onChange} /> : <GoogleClientSetup callbackPath={status.callbackPath} onSaved={onChange} />}
    </Modal>
  );
}

/** Connect flow: authorize, then popup consent (or the paste step on hosted Viper with a Desktop client). */
function useGoogleConnect(selected: readonly GoogleService[], onChange: OnChange, l: PluginLabels) {
  const { t } = useI18n();
  const [phase, setPhase] = React.useState<Phase>({ kind: "pick" });
  const [result, setResult] = useStatus();
  const refresh = async (ok: boolean, message: string) => {
    const next = await googleApi.status();
    if (next.ok) onChange(next.data);
    setPhase({ kind: "pick" });
    if (ok) setResult({ kind: "ok", text: l.done });
    else if (message) setResult({ kind: "error", text: message });
  };
  const connect = async () => {
    if (selected.length === 0) return setResult({ kind: "error", text: l.pickOne });
    const authorization = await googleApi.authorize(selected);
    if (!authorization.ok) return setResult({ kind: "error", text: failureText(authorization, t.account) });
    if (authorization.data.mode === "paste") return setPhase({ kind: "paste", authUrl: authorization.data.authUrl });
    const popup = consentPopup(authorization.data.authUrl, selected);
    if (!popup) { setResult({ kind: "ok", text: l.popupBlocked }); window.location.assign(authorization.data.authUrl); return; }
    setPhase({ kind: "waiting", cancel: popup.cancel });
    const outcome = await popup.result;
    await refresh(outcome.ok, outcome.message);
  };
  const pasted = (next: GoogleStatus) => { onChange(next); setPhase({ kind: "pick" }); setResult({ kind: "ok", text: l.done }); };
  return { phase, result, connect, pasted };
}

function ServicePicker({ status, onChange }: { readonly status: GoogleStatus; readonly onChange: OnChange }) {
  const { locale } = useI18n();
  const l = pluginLabels(locale);
  const granted = status.connection.services;
  const [selected, setSelected] = React.useState<readonly GoogleService[]>(granted.length ? granted : GOOGLE_SERVICES);
  const { phase, result, connect, pasted } = useGoogleConnect(selected, onChange, l);
  if (phase.kind === "paste") return <PasteStep authUrl={phase.authUrl} onDone={pasted} />;
  return (
    <div className="space-y-5 pt-2">
      <FormGroups>
        <FormGroup>
          <ul className="divide-y divide-border/70 overflow-hidden rounded-lg border border-border/70">
            {GOOGLE_SERVICES.map((service) => (
              <ServiceToggle key={service} service={service} on={selected.includes(service)} granted={granted.includes(service)}
                onToggle={(on) => setSelected(on ? [...selected, service] : selected.filter((item) => item !== service))} />
            ))}
          </ul>
          {status.connection.connected && status.connection.email ? <p className="text-xs text-muted-foreground">{l.connectedAs(status.connection.email)}</p> : null}
        </FormGroup>
        <FormGroup>
          <p className="min-w-0 truncate text-xs text-muted-foreground">
            {l.clientLabel}: <span className="font-mono">{status.client.clientId}</span> ({status.client.type === "web" ? l.web : l.desktop})
          </p>
        </FormGroup>
      </FormGroups>
      {phase.kind === "waiting" ? (
        <div className="flex items-center gap-2 rounded-lg border border-border/70 px-3 py-2.5 text-[13px]"><Loader2 className="size-4 animate-spin" />{l.waiting}</div>
      ) : null}
      <ResultStatus status={result} />
      <FormFooter start={<RemoveClientButton onChange={onChange} />}>
        {phase.kind === "waiting"
          ? <Button type="button" variant="outline" size="sm" onClick={phase.cancel}>{l.cancelWait}</Button>
          : <Button type="button" size="sm" onClick={() => void connect()}>{status.connection.connected ? l.reconnect : l.connectGoogle}</Button>}
      </FormFooter>
    </div>
  );
}

function ServiceToggle({ service, on, granted, onToggle }: { readonly service: GoogleService; readonly on: boolean; readonly granted: boolean; readonly onToggle: (on: boolean) => void }) {
  const { locale } = useI18n();
  const l = pluginLabels(locale);
  const [name, description] = l.services[service];
  const { icon: Icon, tint } = SERVICE_ICONS[service];
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <span aria-hidden className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg", tint)}><Icon className="size-5" /></span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-[13px] font-medium">
          {name}
          {granted ? <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-emerald-700 dark:text-emerald-300">{l.connected}</span> : null}
        </div>
        <p className="truncate text-xs text-muted-foreground">{description}</p>
      </div>
      <button type="button" role="switch" aria-checked={on} aria-label={name} onClick={() => onToggle(!on)}
        className={cn("relative h-6 w-10 shrink-0 rounded-full transition-colors outline-none focus-visible:ring-4 focus-visible:ring-[var(--brand-viper)]/20",
          on ? "bg-[var(--brand-viper)]" : "bg-muted-foreground/30")}>
        <span className={cn("absolute top-1 size-4 rounded-full bg-white shadow transition-all", on ? "left-5" : "left-1")} />
      </button>
    </li>
  );
}

/** Hosted Viper + Desktop client: approve on Google, then paste the address the browser landed on. */
function PasteStep({ authUrl, onDone }: { readonly authUrl: string; readonly onDone: OnChange }) {
  const { t, locale } = useI18n();
  const l = pluginLabels(locale);
  const [value, setValue] = React.useState("");
  const [status, setStatus] = useStatus();
  const submit = async () => {
    setStatus({ kind: "busy" });
    const result = await googleApi.pasteRedirect(value.trim());
    if (result.ok) onDone(result.data); else setStatus({ kind: "error", text: failureText(result, t.account) });
  };
  return (
    <div className="space-y-5 pt-2">
      <FormGroup>
        <p className="text-[13px] leading-5 text-muted-foreground">{l.pasteDesc}</p>
        <a href={authUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-xs font-medium text-[var(--brand-viper)] hover:underline">
          {l.openGoogle}<ExternalLink className="size-3" />
        </a>
        <Field id="google-paste-url" label={l.pasteTitle}>
          <TextArea id="google-paste-url" value={value} onChange={(event) => setValue(event.target.value)} rows={3} placeholder={l.pastePlaceholder}
            spellCheck={false} className="font-mono text-xs" />
        </Field>
      </FormGroup>
      <ResultStatus status={status} />
      <FormFooter>
        <Button type="button" size="sm" disabled={!value.includes("code=") || status.kind === "busy"} onClick={() => void submit()}>
          <BusyLabel busy={status.kind === "busy"} idle={l.pasteSubmit} working={l.saving} />
        </Button>
      </FormFooter>
    </div>
  );
}

function RemoveClientButton({ onChange }: { readonly onChange: OnChange }) {
  const { locale } = useI18n();
  const l = pluginLabels(locale);
  const [confirming, setConfirming] = React.useState(false);
  const remove = async () => { const result = await googleApi.removeClient(); if (result.ok) onChange(result.data); };
  return (
    <>
      <Button type="button" variant="ghost" size="sm" className={dangerGhostClass} onClick={() => setConfirming(true)}><Trash2 className="size-3.5" />{l.removeClient}</Button>
      <ConfirmModal open={confirming} onClose={() => setConfirming(false)} onConfirm={() => void remove()} title={l.removeClient}
        description={l.removeConfirm} confirmLabel={l.removeClient} cancelLabel={l.cancel} />
    </>
  );
}
