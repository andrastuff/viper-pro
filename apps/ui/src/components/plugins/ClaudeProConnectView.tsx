"use client";

import * as React from "react";
import { ExternalLink, KeyRound, Loader2, Sparkles, Unplug, Zap } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { dangerGhostClass, Field, FormFooter, FormGroup, FormGroups, FormStatus, SecretInput } from "@/components/ui/form";
import { cn } from "@/lib/utils";
import type { ClaudeAuthMode, ClaudeStatus } from "@/lib/plugins/claude-api";
import { BridgeModelList, BridgeModelRow, BridgeNote, StepHeading } from "./ModelBridgeParts";

interface ViewProps {
  readonly status: ClaudeStatus;
  readonly busy: boolean;
  readonly onConnectPro: (tokenOrCode?: string, mode?: ClaudeAuthMode) => Promise<void>;
  readonly onSwitchAuth: (mode: ClaudeAuthMode) => Promise<void>;
  readonly onDisconnect: () => Promise<void>;
}

const FALLBACK_AUTH_URL =
  "https://claude.ai/oauth/authorize?code=true&client_id=9d1c250a-e61b-44d9-88ed-5944d1962f5e&response_type=code&redirect_uri=https%3A%2F%2Fconsole.anthropic.com%2Foauth%2Fcode%2Fcallback&scope=org%3Acreate_api_key+user%3Aprofile+user%3Ainference";

/** One selectable option (auth source / default mode): title, explanation, selected state with the brand accent. */
function OptionRow({ selected, disabled, onSelect, icon, title, description }: {
  readonly selected: boolean; readonly disabled?: boolean; readonly onSelect: () => void;
  readonly icon?: React.ReactNode; readonly title: React.ReactNode; readonly description: React.ReactNode;
}) {
  return (
    <button type="button" aria-pressed={selected} disabled={disabled} onClick={onSelect}
      className={cn("w-full rounded-lg border px-3 py-2.5 text-left transition-colors outline-none focus-visible:ring-3 focus-visible:ring-[var(--brand-viper)]/15 disabled:cursor-default",
        selected ? "border-[var(--brand-viper)]/60 bg-[var(--brand-viper)]/5" : "border-border/70 hover:bg-muted/40")}>
      <span className="flex items-center gap-1.5 text-[13px] font-medium text-foreground">{icon}{title}</span>
      <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">{description}</span>
    </button>
  );
}

function AuthSourceSwitch({ activeSource, busy, onSwitch }: {
  readonly activeSource: ClaudeAuthMode | "none" | undefined;
  readonly busy: boolean;
  readonly onSwitch: (mode: ClaudeAuthMode) => void;
}) {
  const usingPro = activeSource !== "api_key";
  return (
    <FormGroup>
      <StepHeading title="Sumber Default Aktif (Claude / Anthropic)">Bisa ganti saat kuota habis.</StepHeading>
      <div className="grid grid-cols-2 gap-2">
        <OptionRow selected={usingPro} disabled={busy || usingPro} onSelect={() => onSwitch("claude_pro")}
          icon={<Sparkles className="size-3.5 text-[var(--brand-viper)]" />} title="OAuth Bridge" description="Prioritas utama (Claude Pro)" />
        <OptionRow selected={!usingPro} disabled={busy || !usingPro} onSelect={() => onSwitch("api_key")}
          icon={<KeyRound className="size-3.5 text-amber-500" />} title="API Key (.env)" description="Fallback saat kuota habis" />
      </div>
    </FormGroup>
  );
}

function ProStatus({ status }: { readonly status: ClaudeStatus }) {
  if (!status.proConnected) return null;
  if (status.activeAuthSource === "api_key") {
    return (
      <BridgeNote tone="warn" icon={<KeyRound />} title="Sedang Memakai API Key (.env)">
        Koneksi Claude Pro tetap tersimpan. Klik tombol Claude Pro di bawah kapan saja untuk kembali memakai kuota langganan.
      </BridgeNote>
    );
  }
  return (
    <FormStatus tone="ok">
      <span className="block font-medium">Langganan Claude Pro Aktif (Prioritas Utama)</span>
      <span className="mt-0.5 block text-xs opacity-90">Viper Pro memakai kuota Claude Pro Anda tanpa memotong saldo API key di .env.</span>
    </FormStatus>
  );
}

export function ModelListView({ status, busy, onSwitchAuth, onDisconnect }: Pick<ViewProps, "status" | "busy" | "onSwitchAuth" | "onDisconnect">) {
  const models = status.models ?? [];
  return (
    <div className="space-y-5">
      <FormGroups>
        <FormGroup>
          <ProStatus status={status} />
          <p className="text-xs text-muted-foreground">Pilih model melalui pemilih model di chat.</p>
        </FormGroup>
        {status.proConnected && status.hasEnvApiKey ? (
          <AuthSourceSwitch activeSource={status.activeAuthSource} busy={busy} onSwitch={(m) => void onSwitchAuth(m)} />
        ) : null}
        <FormGroup>
          <BridgeModelList>
            {models.map((m) => (
              <BridgeModelRow key={m.id} name={m.name} description={m.description} badge={m.badge}
                activeLabel={status.activeModel === m.id ? "Aktif di Chat" : undefined} />
            ))}
          </BridgeModelList>
        </FormGroup>
      </FormGroups>
      {status.proConnected ? (
        <FormFooter start={
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void onDisconnect()} className={dangerGhostClass}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Unplug className="size-3.5" />}
            Putuskan Sambungan
          </Button>}>
          <span className="text-xs text-muted-foreground">Sumber: {status.source === "manual" ? "OAuth Token" : "Kredensial Lokal"}</span>
        </FormFooter>
      ) : null}
    </div>
  );
}

function DetectedRow({ status, busy, onConnect }: { readonly status: ClaudeStatus; readonly busy: boolean; readonly onConnect: () => void }) {
  if (!status.detected) return null;
  return (
    <FormGroup>
      <div className="flex items-center justify-between gap-3">
        <StepHeading title="Kredensial Terdeteksi di Perangkat">
          {status.detectedSource === "keychain" ? "Keychain sistem" : "~/.claude/.credentials.json"}
        </StepHeading>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onConnect} className="shrink-0">
          <Zap className="size-3.5" /> 1-Klik Sambungkan
        </Button>
      </div>
    </FormGroup>
  );
}

function DefaultChoice({ mode, setMode }: { readonly mode: ClaudeAuthMode; readonly setMode: (m: ClaudeAuthMode) => void }) {
  return (
    <FormGroup>
      <StepHeading title="API Key (.env) juga terdeteksi — pilih default setelah terhubung:" />
      <div className="space-y-2">
        <OptionRow selected={mode === "claude_pro"} onSelect={() => setMode("claude_pro")}
          title="Claude Pro" description="Rekomendasi — prioritas di atas API Key" />
        <OptionRow selected={mode === "api_key"} onSelect={() => setMode("api_key")}
          title="API Key (.env)" description="Tetap pakai API Key dulu, simpan Pro sebagai cadangan" />
      </div>
    </FormGroup>
  );
}

export function OAuthConnectView({ status, busy, onConnectPro }: Pick<ViewProps, "status" | "busy" | "onConnectPro">) {
  const [codeOrToken, setCodeOrToken] = React.useState("");
  const [defaultMode, setDefaultMode] = React.useState<ClaudeAuthMode>("claude_pro");
  const authUrl = status.authUrl || FALLBACK_AUTH_URL;

  return (
    <div className="space-y-5">
      <FormGroups>
        {status.hasEnvApiKey ? <DefaultChoice mode={defaultMode} setMode={setDefaultMode} /> : null}
        <FormGroup>
          <StepHeading title="Langkah 1: Buka Otorisasi Claude.ai">
            Buka halaman otorisasi resmi Anthropic Claude di browser Anda, lalu klik <strong>Authorize</strong>.
          </StepHeading>
          <a href={authUrl} target="_blank" rel="noreferrer" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "w-full")}>
            <ExternalLink className="size-3.5" /> Buka Halaman Otorisasi Claude.ai (Tab Baru)
          </a>
        </FormGroup>
        <FormGroup>
          <Field id="auth-code-input" label="Langkah 2: Tempel Kode Otorisasi atau Token OAuth">
            <SecretInput id="auth-code-input" value={codeOrToken} onChange={setCodeOrToken} autoComplete="off"
              placeholder="Tempel kode otorisasi atau token Claude di sini..." />
          </Field>
        </FormGroup>
        <DetectedRow status={status} busy={busy} onConnect={() => void onConnectPro(undefined, defaultMode)} />
      </FormGroups>
      <FormFooter>
        <Button type="button" size="sm" disabled={busy || !codeOrToken.trim()} onClick={() => void onConnectPro(codeOrToken.trim(), defaultMode)}>
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
          Verifikasi &amp; Hubungkan Akun Claude
        </Button>
      </FormFooter>
    </div>
  );
}
