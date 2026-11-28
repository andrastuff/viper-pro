"use client";

import * as React from "react";
import { ExternalLink, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmModal, Modal } from "@/components/ui/modal";
import { BusyLabel, StatusText, failureText, useStatus } from "@/components/settings/settings-ui";
import { consentPopup, googleApi, GOOGLE_SERVICES, type GoogleService, type GoogleStatus } from "@/lib/plugins/google-api";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { GoogleClientSetup } from "./GoogleClientSetup";
import { pluginLabels, SERVICE_ICONS } from "./plugin-labels";

type Phase = { readonly kind: "pick" } | { readonly kind: "waiting"; readonly cancel: () => void } | { readonly kind: "paste"; readonly authUrl: string };

/** Google plugin window: own OAuth client first (once), then choose services and connect (popup consent). */
export function GoogleDialog({ open, status, onClose, onChange, onDisconnect }: {
  readonly open: boolean; readonly status: GoogleStatus; readonly onClose: () => void; readonly onChange: (status: GoogleStatus) => void; readonly onDisconnect?: () => void;
}) {
  const { locale } = useI18n();
  const l = pluginLabels(locale);
  const configured = status.client.configured;
  return (
    <Modal open={open} onClose={onClose} title={configured ? l.pickTitle : l.setupTitle} description={configured ? l.pickDesc : l.setupDesc}
      closeLabel={l.cancel} className="max-h-[calc(100dvh-2rem)] max-w-lg overflow-y-auto"
      footer={status.connection.connected && onDisconnect ? (
        <Button type="button" variant="ghost" size="sm" onClick={onDisconnect} className="text-xs text-rose-600 hover:bg-rose-500/10 hover:text-rose-700">
          {l.disconnect}
        </Button>
      ) : undefined}>
      {configured ? <ServicePicker status={status} onChange={onChange} /> : <GoogleClientSetup callbackPath={status.callbackPath} onSaved={onChange} />}
    </Modal>
  );
}

function ServicePicker({ status, onChange }: { readonly status: GoogleStatus; readonly onChange: (status: GoogleStatus) => void }) {
  const { t, locale } = useI18n();
  const l = pluginLabels(locale);
  const granted = status.connection.services;
  const [selected, setSelected] = React.useState<readonly GoogleService[]>(granted.length ? granted : GOOGLE_SERVICES);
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
  if (phase.kind === "paste") return <PasteStep authUrl={phase.authUrl} onDone={(next) => { onChange(next); setPhase({ kind: "pick" }); setResult({ kind: "ok", text: l.done }); }} />;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <ul className="divide-y divide-border/70 overflow-hidden rounded-2xl border border-border/80">
        {GOOGLE_SERVICES.map((service) => (
          <ServiceToggle key={service} service={service} on={selected.includes(service)} granted={granted.includes(service)}
            clientId={status.client.rawClientId ?? status.client.clientId}
            onToggle={(on) => setSelected(on ? [...selected, service] : selected.filter((item) => item !== service))} />
        ))}
      </ul>
      {status.connection.connected && status.connection.email ? <p className="text-xs text-muted-foreground">{l.connectedAs(status.connection.email)}</p> : null}
      {phase.kind === "waiting" ? (
        <div className="flex items-center justify-between gap-3 rounded-xl bg-muted/50 px-4 py-3 text-sm">
          <span className="inline-flex items-center gap-2"><Loader2 className="size-4 animate-spin" />{l.waiting}</span>
          <Button type="button" variant="ghost" size="sm" onClick={phase.cancel}>{l.cancelWait}</Button>
        </div>
      ) : (
        <Button type="button" className="h-11 rounded-full text-[15px]" onClick={() => void connect()}>
          {status.connection.connected ? l.reconnect : l.connectGoogle}
        </Button>
      )}
      <StatusText status={result} />
      {status.client.shared ? null : <ClientFooter status={status} onChange={onChange} />}
    </div>
  );
}

const API_NAMES: Record<GoogleService, string> = {
  gmail: "gmail.googleapis.com",
  calendar: "calendar-json.googleapis.com",
  contacts: "people.googleapis.com",
  drive: "drive.googleapis.com",
  sheets: "sheets.googleapis.com",
  docs: "docs.googleapis.com",
};

function enableUrl(service: GoogleService, clientId?: string): string {
  const project = clientId ? clientId.split("-")[0] : "";
  const base = `https://console.developers.google.com/apis/api/${API_NAMES[service]}/overview`;
  return project ? `${base}?project=${project}` : base;
}

function ServiceToggle({
  service,
  on,
  granted,
  clientId,
  onToggle,
}: {
  readonly service: GoogleService;
  readonly on: boolean;
  readonly granted: boolean;
  readonly clientId?: string;
  readonly onToggle: (on: boolean) => void;
}) {
  const { locale } = useI18n();
  const l = pluginLabels(locale);
  const [name, description] = l.services[service];
  const { icon: Icon, tint } = SERVICE_ICONS[service];
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <span aria-hidden className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl", tint)}><Icon className="size-5" /></span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-sm font-medium">
          {name}
          {granted ? <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-700 dark:text-emerald-400">{l.connected}</span> : null}
          <a
            href={enableUrl(service, clientId)}
            target="_blank"
            rel="noreferrer noopener"
            title={l.enableInGoogle}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground transition-colors hover:bg-muted hover:text-[var(--brand-viper)]"
          >
            <span>{l.enableInGoogle}</span>
            <ExternalLink className="size-3 opacity-70" />
          </a>
        </div>
        <p className="truncate text-xs text-muted-foreground">{description}</p>
      </div>
      <button type="button" role="switch" aria-checked={on} aria-label={name} onClick={() => onToggle(!on)}
        className={cn("relative h-7 w-12 shrink-0 rounded-full transition-colors outline-none focus-visible:ring-4 focus-visible:ring-[var(--brand-viper)]/20",
          on ? "bg-[var(--brand-viper)]" : "bg-muted-foreground/30")}>
        <span className={cn("absolute top-1 size-5 rounded-full bg-white shadow transition-all", on ? "left-6" : "left-1")} />
      </button>
    </li>
  );
}

/** Hosted Viper + Desktop client: approve on Google, then paste the address the browser landed on. */
function PasteStep({ authUrl, onDone }: { readonly authUrl: string; readonly onDone: (status: GoogleStatus) => void }) {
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
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div><div className="text-sm font-semibold">{l.pasteTitle}</div><p className="mt-1 text-sm leading-6 text-muted-foreground">{l.pasteDesc}</p></div>
      <a href={authUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--brand-viper)] hover:underline">
        {l.openGoogle}<ExternalLink className="size-3.5" />
      </a>
      <textarea value={value} onChange={(event) => setValue(event.target.value)} rows={3} placeholder={l.pastePlaceholder} spellCheck={false}
        className="w-full rounded-xl border border-input/80 bg-background/60 p-3 font-mono text-xs outline-none focus:border-[var(--brand-viper)] focus:ring-4 focus:ring-[var(--brand-viper)]/15" />
      <div className="flex items-center justify-end gap-3">
        <StatusText status={status} />
        <Button type="button" disabled={!value.includes("code=") || status.kind === "busy"} onClick={() => void submit()}>
          <BusyLabel busy={status.kind === "busy"} idle={l.pasteSubmit} working={l.saving} />
        </Button>
      </div>
    </div>
  );
}

function ClientFooter({ status, onChange }: { readonly status: GoogleStatus; readonly onChange: (status: GoogleStatus) => void }) {
  const { locale } = useI18n();
  const l = pluginLabels(locale);
  const [confirming, setConfirming] = React.useState(false);
  const remove = async () => { const result = await googleApi.removeClient(); if (result.ok) onChange(result.data); };
  return (
    <div className="flex items-center justify-between gap-3 border-t border-border/70 pt-3 text-xs text-muted-foreground">
      <span className="min-w-0 truncate">{l.clientLabel}: <span className="font-mono">{status.client.clientId}</span> ({status.client.type === "web" ? l.web : l.desktop})</span>
      <Button type="button" variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive" onClick={() => setConfirming(true)}><Trash2 />{l.removeClient}</Button>
      <ConfirmModal open={confirming} onClose={() => setConfirming(false)} onConfirm={() => void remove()} title={l.removeClient}
        description={l.removeConfirm} confirmLabel={l.removeClient} cancelLabel={l.cancel} />
    </div>
  );
}
