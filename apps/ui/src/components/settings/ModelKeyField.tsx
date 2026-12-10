"use client";

import * as React from "react";
import { ChevronDown, Globe, KeyRound, Link2, RefreshCw } from "lucide-react";
import { Field } from "@/components/auth/AuthShell";
import { Button } from "@/components/ui/button";
import type { KeySourceInfo, KeyState, OAuthSummary } from "@/lib/auth/account-api";
import type { AccountLabels } from "@/lib/auth/account-labels";
import type { ProviderChoice } from "@/lib/auth/pro-auth";
import { cn } from "@/lib/utils";
import { Pill } from "./settings-ui";
import {
  type AuthOptionMode,
  type OAuthModalKind,
  type ProviderFamilyDef,
  defaultEndpointFor,
  isOAuthActiveForFamily,
  isOAuthConnected,
} from "./provider-families";

export function resolveSourceInfo(keyState: KeyState, info?: KeySourceInfo): KeySourceInfo {
  if (info) return info;
  return { active: keyState, hasEnv: keyState === "environment", hasSaved: keyState === "saved" };
}

interface ModelKeyFieldProps {
  readonly family: ProviderFamilyDef;
  readonly currentBackendProvider: string;
  readonly keyState: KeyState;
  readonly sourceInfo?: KeySourceInfo | undefined;
  readonly authMode: AuthOptionMode;
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly endpoints?: Readonly<Record<string, string>> | undefined;
  readonly oauth?: OAuthSummary | undefined;
  readonly providers: readonly ProviderChoice[];
  readonly detecting?: boolean;
  readonly onAuthModeChange: (mode: AuthOptionMode) => void;
  readonly onApiKeyChange: (val: string) => void;
  readonly onBaseUrlChange: (val: string) => void;
  readonly onDetect?: () => void;
  readonly onOpenOAuth: (kind: OAuthModalKind) => void;
  readonly l: AccountLabels;
  readonly tAuth: { readonly showPassword: string; readonly hidePassword: string };
}

export function ModelKeyField(props: ModelKeyFieldProps) {
  const { family, authMode, l } = props;
  const info = resolveSourceInfo(props.keyState, props.sourceInfo);
  const oauthConnected = isOAuthConnected(family.id, props.oauth, props.providers);
  const oauthActive = isOAuthActiveForFamily(family.id, props.currentBackendProvider, props.oauth);
  const defaultEp = defaultEndpointFor(family.id, props.apiKey, props.endpoints);

  if (family.id === "ollama") {
    return (
      <div className="mt-4">
        <EndpointAccordion defaultOpen baseUrl={props.baseUrl} placeholder={defaultEp}
          onChange={props.onBaseUrlChange} onDetect={props.onDetect} detecting={props.detecting} l={l} />
      </div>
    );
  }

  return (
    <div className="mt-5 space-y-3 border-t border-border/60 pt-4">
      <AuthSourceOptions family={family} info={info} selected={authMode} oauthConnected={oauthConnected}
        oauthActive={oauthActive} onSelect={props.onAuthModeChange} l={l} />
      {authMode === "oauth" && family.oauthModal ? (
        <OAuthPanel family={family} connected={oauthConnected} active={oauthActive}
          onOpen={() => props.onOpenOAuth(family.oauthModal!)} l={l} />
      ) : null}
      {authMode === "saved" ? (
        <ApiKeyDetectRow value={props.apiKey} placeholder={info.hasSaved ? "••••••••••••" : "sk-…"}
          hint={inputHint(info, l)} detecting={props.detecting} onChange={props.onApiKeyChange}
          onDetect={props.onDetect} l={l} tAuth={props.tAuth} />
      ) : null}
      {authMode === "environment" ? (
        <EnvActiveBar hint={l.keySourceEnvHint} detecting={props.detecting} onDetect={props.onDetect} l={l} />
      ) : null}
      {authMode !== "oauth" ? (
        <EndpointAccordion defaultOpen={Boolean(props.baseUrl)} baseUrl={props.baseUrl} placeholder={defaultEp}
          onChange={props.onBaseUrlChange} l={l} />
      ) : null}
    </div>
  );
}

function inputHint(info: KeySourceInfo, l: AccountLabels): string {
  if (info.hasSaved) return l.apiKeyHint;
  if (info.hasEnv) return l.keySourceSavedHint;
  return l.apiKeyRequired;
}

function ApiKeyDetectRow({ value, placeholder, hint, detecting, onChange, onDetect, l, tAuth }: {
  readonly value: string; readonly placeholder: string; readonly hint: string;
  readonly detecting?: boolean | undefined; readonly onChange: (val: string) => void;
  readonly onDetect?: (() => void) | undefined; readonly l: AccountLabels;
  readonly tAuth: { readonly showPassword: string; readonly hidePassword: string };
}) {
  return (
    <div className="space-y-2 rounded-xl border border-border/70 bg-muted/20 p-3.5">
      <Field label={l.apiKey} type="password" autoComplete="off" spellCheck={false} value={value}
        placeholder={placeholder} onChange={(e) => onChange(e.target.value)}
        reveal={{ show: tAuth.showPassword, hide: tAuth.hidePassword }} />
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <span className="text-xs text-muted-foreground">{hint}</span>
        {onDetect ? (
          <Button type="button" variant="outline" size="sm" disabled={detecting} onClick={onDetect}>
            <RefreshCw className={cn("size-3.5 mr-1.5", detecting && "animate-spin")} />
            {detecting ? l.detectingModels : l.detectModels}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function EnvActiveBar({ hint, detecting, onDetect, l }: {
  readonly hint: string; readonly detecting?: boolean | undefined;
  readonly onDetect?: (() => void) | undefined; readonly l: AccountLabels;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-muted/20 px-3.5 py-2.5 text-xs">
      <span className="text-muted-foreground">{hint}</span>
      {onDetect ? (
        <Button type="button" variant="outline" size="sm" disabled={detecting} onClick={onDetect}>
          <RefreshCw className={cn("size-3.5 mr-1.5", detecting && "animate-spin")} />
          {detecting ? l.detectingModels : l.detectModels}
        </Button>
      ) : null}
    </div>
  );
}

function EndpointAccordion({ defaultOpen = false, baseUrl, placeholder, onChange, onDetect, detecting, l }: {
  readonly defaultOpen?: boolean; readonly baseUrl: string; readonly placeholder: string;
  readonly onChange: (val: string) => void; readonly onDetect?: (() => void) | undefined;
  readonly detecting?: boolean | undefined; readonly l: AccountLabels;
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  return (
    <div className="rounded-xl border border-border/60 bg-muted/15 px-3.5 py-2.5">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 text-left text-xs text-muted-foreground hover:text-foreground">
        <span className="flex min-w-0 items-center gap-1.5">
          <Globe className="size-3.5 shrink-0" />
          <span className="font-medium text-foreground/80 shrink-0">{l.endpointLabel}:</span>
          <span className="truncate font-mono text-[11px]">{baseUrl.trim() || placeholder}</span>
        </span>
        <ChevronDown className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-180")} />
      </button>
      {open ? (
        <div className="mt-2.5 space-y-2 border-t border-border/50 pt-2.5">
          <Field label={l.endpointLabel} value={baseUrl} placeholder={placeholder} autoComplete="off" spellCheck={false}
            maxLength={300} onChange={(e) => onChange(e.target.value)} hint={l.endpointHint} />
          {onDetect ? (
            <div className="flex justify-end">
              <Button type="button" variant="outline" size="sm" disabled={detecting} onClick={onDetect}>
                <RefreshCw className={cn("size-3.5 mr-1.5", detecting && "animate-spin")} />
                {detecting ? l.detectingModels : l.detectModels}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function OAuthPanel({ family, connected, active, onOpen, l }: {
  readonly family: ProviderFamilyDef; readonly connected: boolean; readonly active: boolean;
  readonly onOpen: () => void; readonly l: AccountLabels;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/80 bg-muted/25 p-3.5 text-xs">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-center gap-2 font-semibold text-foreground">
          <Link2 className="size-3.5 shrink-0 text-[var(--brand-viper)]" />
          <span className="truncate">{family.oauthLabel}</span>
          <Pill tone={connected ? "good" : "muted"}>{connected ? l.oauthConnected : l.oauthNotConnected}</Pill>
        </div>
        <p className="text-muted-foreground">
          {connected
            ? (active ? "Langganan OAuth sedang aktif dipakai untuk penyedia ini." : "Akun OAuth terhubung. Klik Simpan untuk mengaktifkan, atau kelola akun.")
            : "Hubungkan akun OAuth untuk memakai paket langganan & mendeteksi model otomatis."}
        </p>
      </div>
      <Button type="button" variant="outline" size="sm" onClick={onOpen} className="shrink-0">
        <KeyRound className="size-3.5 mr-1.5" />
        {connected ? l.manageOAuth : l.connectOAuth}
      </Button>
    </div>
  );
}

function envOptionBadge(info: KeySourceInfo, oauthActive: boolean, l: AccountLabels) {
  if (!info.hasEnv) return { text: l.keyMissing, tone: "muted" as const };
  return info.active === "environment" && !oauthActive ? { text: "Aktif", tone: "good" as const } : { text: "Tersedia", tone: "muted" as const };
}

function savedOptionBadge(info: KeySourceInfo, oauthActive: boolean) {
  if (!info.hasSaved) return { text: "Input baru", tone: "muted" as const };
  return info.active === "saved" && !oauthActive ? { text: "Aktif", tone: "good" as const } : { text: "Tersimpan", tone: "muted" as const };
}

function oauthOptionBadge(oauthConnected: boolean, oauthActive: boolean, l: AccountLabels) {
  if (oauthActive) return { text: "Aktif", tone: "good" as const };
  return { text: oauthConnected ? l.oauthConnected : l.oauthNotConnected, tone: oauthConnected ? ("good" as const) : ("muted" as const) };
}

function AuthSourceOptions({ family, info, selected, oauthConnected, oauthActive, onSelect, l }: {
  readonly family: ProviderFamilyDef; readonly info: KeySourceInfo; readonly selected: AuthOptionMode;
  readonly oauthConnected: boolean; readonly oauthActive: boolean;
  readonly onSelect: (mode: AuthOptionMode) => void; readonly l: AccountLabels;
}) {
  const cols = family.oauthModal ? "sm:grid-cols-3" : "sm:grid-cols-2";
  const envBadge = envOptionBadge(info, oauthActive, l);
  const savedBadge = savedOptionBadge(info, oauthActive);
  const oauthBadge = oauthOptionBadge(oauthConnected, oauthActive, l);
  return (
    <div className="space-y-2">
      <span className="block text-xs font-medium tracking-wide text-foreground/80">{l.keySourceLabel}</span>
      <div role="radiogroup" aria-label={l.keySourceLabel} className={cn("grid gap-2", cols)}>
        <SourceOptionButton active={selected === "environment"} disabled={!info.hasEnv} title={l.keySourceEnv}
          badge={envBadge.text} badgeTone={envBadge.tone} onClick={() => onSelect("environment")} />
        <SourceOptionButton active={selected === "saved"} disabled={false} title={l.keySourceSaved}
          badge={savedBadge.text} badgeTone={savedBadge.tone} onClick={() => onSelect("saved")} />
        {family.oauthModal ? (
          <SourceOptionButton active={selected === "oauth"} disabled={false} title={family.oauthLabel ?? l.keySourceOAuth}
            badge={oauthBadge.text} badgeTone={oauthBadge.tone} onClick={() => onSelect("oauth")} />
        ) : null}
      </div>
    </div>
  );
}

function SourceOptionButton({ active, disabled, title, badge, badgeTone, onClick }: {
  readonly active: boolean; readonly disabled: boolean; readonly title: string;
  readonly badge: string; readonly badgeTone: "good" | "muted"; readonly onClick: () => void;
}) {
  return (
    <button type="button" role="radio" aria-checked={active} disabled={disabled} onClick={onClick}
      className={cn("flex flex-col items-start gap-1.5 rounded-xl border px-3 py-2.5 text-left text-xs transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
        active ? "border-[var(--brand-viper)] bg-[var(--brand-viper)]/[0.06] shadow-xs" : "border-border/80 hover:bg-muted/40")}>
      <span className="flex w-full items-center justify-between gap-2">
        <span className="truncate font-semibold text-foreground">{title}</span>
        <span aria-hidden className={cn("size-3.5 shrink-0 rounded-full border-2 transition-colors",
          active ? "border-[var(--brand-viper)] bg-[var(--brand-viper)] shadow-[inset_0_0_0_2px_var(--card)]" : "border-muted-foreground/40")} />
      </span>
      <Pill tone={badgeTone}>{badge}</Pill>
    </button>
  );
}
