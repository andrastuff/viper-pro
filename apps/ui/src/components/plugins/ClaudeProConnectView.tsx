"use client";

import * as React from "react";
import { Check, CheckCircle2, ExternalLink, KeyRound, Loader2, ShieldCheck, Sparkles, Unplug, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { ClaudeAuthMode, ClaudeModelItem, ClaudeStatus } from "@/lib/plugins/claude-api";

interface ViewProps {
  readonly status: ClaudeStatus;
  readonly busy: boolean;
  readonly onConnectPro: (tokenOrCode?: string, mode?: ClaudeAuthMode) => Promise<void>;
  readonly onSwitchAuth: (mode: ClaudeAuthMode) => Promise<void>;
  readonly onDisconnect: () => Promise<void>;
  readonly onActivateModel: (model: string) => Promise<void>;
}

function ModelRow({
  m,
  active,
  busy,
  id,
  onActivate,
}: {
  readonly m: ClaudeModelItem;
  readonly active: boolean;
  readonly busy: boolean;
  readonly id: boolean;
  readonly onActivate: () => void;
}) {
  return (
    <div className="flex items-center justify-between rounded-xl border border-border/60 bg-background/80 p-3 transition-colors hover:border-input">
      <div className="min-w-0 flex-1 pr-3">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-foreground text-xs">{m.name}</span>
          {m.badge ? (
            <span className="rounded-md border border-[var(--brand-viper)]/30 bg-[var(--brand-viper)]/10 px-1.5 py-0.2 text-[10px] font-medium text-[var(--brand-viper)]">
              {m.badge}
            </span>
          ) : null}
        </div>
        <p className="mt-0.5 text-[11px] text-muted-foreground truncate">{m.description}</p>
      </div>
      {active ? (
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 shrink-0">
          <Check className="size-3" /> {id ? "Aktif di Chat" : "Active in Chat"}
        </span>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={onActivate}
          className="h-7 text-xs shrink-0 hover:bg-[var(--brand-viper)] hover:text-white"
        >
          {id ? "Gunakan" : "Use"}
        </Button>
      )}
    </div>
  );
}

function AuthSourceSwitch({
  activeSource,
  busy,
  onSwitch,
}: {
  readonly activeSource: ClaudeAuthMode | "none" | undefined;
  readonly busy: boolean;
  readonly onSwitch: (mode: ClaudeAuthMode) => void;
}) {
  const usingPro = activeSource !== "api_key";
  const btn = "flex-1 rounded-xl border px-3 py-2 text-left transition-colors disabled:opacity-60";
  const active = "border-[var(--brand-viper)] bg-[var(--brand-viper)]/10 text-foreground";
  const idle = "border-border/70 bg-background/70 text-muted-foreground hover:border-input hover:text-foreground";
  return (
    <div className="rounded-2xl border border-border/80 bg-muted/30 p-3 space-y-2">
      <div className="flex items-center justify-between text-xs font-semibold text-foreground">
        <span>Sumber Default Aktif (Claude / Anthropic)</span>
        <span className="text-[11px] font-normal text-muted-foreground">Bisa ganti saat kuota habis</span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" disabled={busy || usingPro} onClick={() => onSwitch("claude_pro")} className={cn(btn, usingPro ? active : idle)}>
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            <Sparkles className="size-3.5 text-[var(--brand-viper)]" /> OAuth Bridge
          </div>
          <p className="mt-0.5 text-[11px] text-muted-foreground">Prioritas utama (Claude Pro)</p>
        </button>
        <button type="button" disabled={busy || !usingPro} onClick={() => onSwitch("api_key")} className={cn(btn, !usingPro ? active : idle)}>
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            <KeyRound className="size-3.5 text-amber-500" /> API Key (.env)
          </div>
          <p className="mt-0.5 text-[11px] text-muted-foreground">Fallback saat kuota habis</p>
        </button>
      </div>
    </div>
  );
}

function StatusBanner({ status }: { readonly status: ClaudeStatus }) {
  if (!status.proConnected) return null;
  const usingApi = status.activeAuthSource === "api_key";
  return (
    <div className={cn("rounded-2xl border p-3.5 text-xs",
      usingApi
        ? "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
        : "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300")}>
      <div className="flex items-center gap-2 font-semibold">
        {usingApi ? <KeyRound className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
          : <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />}
        {usingApi ? "Sedang Memakai API Key (.env)" : "Langganan Claude Pro Aktif (Prioritas Utama)"}
      </div>
      <p className="mt-1 text-[11px] leading-relaxed opacity-90">
        {usingApi
          ? "Koneksi Claude Pro tetap tersimpan. Klik tombol Claude Pro di bawah kapan saja untuk kembali memakai kuota langganan."
          : "Viper Pro memakai kuota Claude Pro Anda tanpa memotong saldo API key di .env."}
      </p>
    </div>
  );
}

export function ModelListView({
  status,
  busy,
  onActivateModel,
  onSwitchAuth,
  onDisconnect,
}: Pick<ViewProps, "status" | "busy" | "onActivateModel" | "onSwitchAuth" | "onDisconnect">) {
  const { locale } = useI18n();
  const id = locale === "id";
  const models = status.models ?? [];
  return (
    <div className="space-y-4">
      <StatusBanner status={status} />
      {status.proConnected && status.hasEnvApiKey ? (
        <AuthSourceSwitch activeSource={status.activeAuthSource} busy={busy} onSwitch={(m) => void onSwitchAuth(m)} />
      ) : null}

      <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
        {models.map((m) => (
          <ModelRow
            key={m.id}
            m={m}
            active={status.activeModel === m.id}
            busy={busy}
            id={id}
            onActivate={() => void onActivateModel(m.id)}
          />
        ))}
      </div>

      {status.proConnected ? (
        <div className="flex items-center justify-between pt-2 border-t border-border/60">
          <span className="text-[11px] text-muted-foreground flex items-center gap-1">
            <ShieldCheck className="size-3.5 text-emerald-500" />
            {id ? "Sumber" : "Source"}: {status.source === "manual" ? "OAuth Token" : (id ? "Kredensial Lokal" : "Local Credential")}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => void onDisconnect()}
            className="text-xs text-rose-600 hover:bg-rose-500/10 hover:text-rose-700 h-8 gap-1"
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Unplug className="size-3.5" />}
            {id ? "Putuskan Sambungan" : "Disconnect"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function DetectedCard({
  status,
  busy,
  onConnect,
}: {
  readonly status: ClaudeStatus;
  readonly busy: boolean;
  readonly onConnect: () => void;
}) {
  if (!status.detected) return null;
  return (
    <div className="pt-2 border-t border-border/60">
      <div className="rounded-xl border border-border/70 bg-muted/20 p-3 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <span className="block text-xs font-semibold text-foreground">Kredensial Terdeteksi di Perangkat</span>
          <span className="block text-[11px] text-muted-foreground truncate">
            {status.detectedSource === "keychain" ? "Keychain sistem" : "~/.claude/.credentials.json"}
          </span>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={onConnect}
          className="h-8 text-xs shrink-0 gap-1.5"
        >
          <Zap className="size-3.5 text-[var(--brand-viper)]" /> 1-Klik Sambungkan
        </Button>
      </div>
    </div>
  );
}

function DefaultChoiceBox({
  mode,
  setMode,
}: {
  readonly mode: ClaudeAuthMode;
  readonly setMode: (m: ClaudeAuthMode) => void;
}) {
  return (
    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 space-y-2 text-xs">
      <p className="font-semibold text-amber-800 dark:text-amber-300">
        API Key (.env) juga terdeteksi — pilih default setelah terhubung:
      </p>
      <div className="space-y-1.5">
        <label className="flex items-center gap-2 cursor-pointer text-foreground">
          <input type="radio" name="claude-default-mode" checked={mode === "claude_pro"} onChange={() => setMode("claude_pro")} />
          <span><strong>Claude Pro</strong> (Rekomendasi — prioritas di atas API Key)</span>
        </label>
        <label className="flex items-center gap-2 cursor-pointer text-muted-foreground">
          <input type="radio" name="claude-default-mode" checked={mode === "api_key"} onChange={() => setMode("api_key")} />
          <span>Tetap pakai <strong>API Key (.env)</strong> dulu, simpan Pro sebagai cadangan</span>
        </label>
      </div>
    </div>
  );
}

export function OAuthConnectView({
  status,
  busy,
  onConnectPro,
}: Pick<ViewProps, "status" | "busy" | "onConnectPro">) {
  const [codeOrToken, setCodeOrToken] = React.useState("");
  const [defaultMode, setDefaultMode] = React.useState<ClaudeAuthMode>("claude_pro");
  const authUrl =
    status.authUrl ||
    "https://claude.ai/oauth/authorize?code=true&client_id=9d1c250a-e61b-44d9-88ed-5944d1962f5e&response_type=code&redirect_uri=https%3A%2F%2Fconsole.anthropic.com%2Foauth%2Fcode%2Fcallback&scope=org%3Acreate_api_key+user%3Aprofile+user%3Ainference";

  return (
    <div className="space-y-4">
      {status.hasEnvApiKey ? <DefaultChoiceBox mode={defaultMode} setMode={setDefaultMode} /> : null}

      <div className="rounded-2xl border border-[var(--brand-viper)]/30 bg-[var(--brand-viper)]/5 p-4 space-y-2 text-xs">
        <span className="font-semibold text-foreground block text-sm">Langkah 1: Buka Otorisasi Claude.ai</span>
        <p className="text-muted-foreground text-[12px] leading-relaxed">
          Klik tautan di bawah untuk membuka halaman otorisasi resmi Anthropic Claude di browser Anda, lalu klik <strong>Authorize</strong>:
        </p>
        <a
          href={authUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--brand-viper)] px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:brightness-110 transition-all w-full"
        >
          <ExternalLink className="size-4" /> Buka Halaman Otorisasi Claude.ai (Tab Baru)
        </a>
      </div>

      <div className="space-y-2 pt-1">
        <label htmlFor="auth-code-input" className="block text-xs font-semibold text-foreground">
          Langkah 2: Tempel Kode Otorisasi atau Token OAuth
        </label>
        <input
          id="auth-code-input"
          type="text"
          value={codeOrToken}
          onChange={(e) => setCodeOrToken(e.target.value)}
          placeholder="Tempel kode otorisasi atau token Claude di sini..."
          className="w-full rounded-xl border border-border bg-background px-3 py-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-[var(--brand-viper)]/30"
        />
        <Button
          type="button"
          disabled={busy || !codeOrToken.trim()}
          onClick={() => void onConnectPro(codeOrToken.trim(), defaultMode)}
          className="w-full gap-2 text-xs font-medium h-10 bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm"
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
          Verifikasi & Hubungkan Akun Claude
        </Button>
      </div>

      <DetectedCard status={status} busy={busy} onConnect={() => void onConnectPro(undefined, defaultMode)} />
    </div>
  );
}
