"use client";

import * as React from "react";
import { Check, CheckCircle2, ExternalLink, Loader2, ShieldCheck, Sparkles, Unplug, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ClaudeModelItem, ClaudeStatus } from "@/lib/plugins/claude-api";

interface ViewProps {
  readonly status: ClaudeStatus;
  readonly busy: boolean;
  readonly onConnectPro: (tokenOrCode?: string) => Promise<void>;
  readonly onDisconnect: () => Promise<void>;
  readonly onActivateModel: (model: string) => Promise<void>;
}

function ModelRow({
  m,
  active,
  busy,
  onActivate,
}: {
  readonly m: ClaudeModelItem;
  readonly active: boolean;
  readonly busy: boolean;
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
          <Check className="size-3" /> Aktif di Chat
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
          Gunakan
        </Button>
      )}
    </div>
  );
}

export function ModelListView({
  status,
  busy,
  onActivateModel,
  onDisconnect,
}: Pick<ViewProps, "status" | "busy" | "onActivateModel" | "onDisconnect">) {
  const models = status.models ?? [];
  return (
    <div className="space-y-4">
      {status.proConnected ? (
        <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs text-emerald-800 dark:text-emerald-300">
          <div className="flex items-center gap-2 font-semibold text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            Langganan Claude Pro Aktif
          </div>
          <p className="mt-1 leading-relaxed text-emerald-700/90 dark:text-emerald-300/90 text-[11px]">
            Viper Pro terhubung menggunakan kuota Claude Pro Anda tanpa tagihan token API per penggunaan.
          </p>
        </div>
      ) : null}

      <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
        {models.map((m) => (
          <ModelRow
            key={m.id}
            m={m}
            active={status.activeModel === m.id}
            busy={busy}
            onActivate={() => void onActivateModel(m.id)}
          />
        ))}
      </div>

      {status.proConnected ? (
        <div className="flex items-center justify-between pt-2 border-t border-border/60">
          <span className="text-[11px] text-muted-foreground flex items-center gap-1">
            <ShieldCheck className="size-3.5 text-emerald-500" /> Sumber: {status.source === "keychain" ? "macOS Keychain" : "OAuth Token"}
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
            Putuskan Sambungan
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
          <span className="block text-xs font-semibold text-foreground">Terdeteksi di Mac</span>
          <span className="block text-[11px] text-muted-foreground truncate">
            {status.detectedSource === "keychain" ? "macOS Keychain" : "~/.claude/.credentials.json"}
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

export function OAuthConnectView({
  status,
  busy,
  onConnectPro,
}: Pick<ViewProps, "status" | "busy" | "onConnectPro">) {
  const [codeOrToken, setCodeOrToken] = React.useState("");
  const authUrl =
    status.authUrl ||
    "https://claude.ai/oauth/authorize?code=true&client_id=9d1c250a-e61b-44d9-88ed-5944d1962f5e&response_type=code&redirect_uri=https%3A%2F%2Fconsole.anthropic.com%2Foauth%2Fcode%2Fcallback&scope=org%3Acreate_api_key+user%3Aprofile+user%3Ainference";

  return (
    <div className="space-y-4">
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
          onClick={() => void onConnectPro(codeOrToken.trim())}
          className="w-full gap-2 text-xs font-medium h-10 bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm"
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
          Verifikasi & Hubungkan Akun Claude
        </Button>
      </div>

      <DetectedCard status={status} busy={busy} onConnect={() => void onConnectPro()} />
    </div>
  );
}
