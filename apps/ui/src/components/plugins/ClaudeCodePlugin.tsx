"use client";

import * as React from "react";
import { Modal } from "@/components/ui/modal";
import { claudeApi, type ClaudeAuthMode, type ClaudeStatus } from "@/lib/plugins/claude-api";
import { cn } from "@/lib/utils";
import { ClaudeLogo } from "./BrandIcons";
import { ModelListView, OAuthConnectView } from "./ClaudeProConnectView";
import { AntigravityPlugin } from "./AntigravityPlugin";
import { ChatGPTPlugin, DeepSeekPlugin } from "./DeepSeekPlugin";
import { accountApi } from "@/lib/auth/account-api";
import { PluginGroup, PluginList, PluginRow, type PluginState } from "./plugin-ui";
import { ChatGptPlugin } from "./ChatGptPlugin";

function cardSubtitle(status: ClaudeStatus | null): string {
  if (status?.proConnected && status.activeAuthSource === "api_key") {
    return "OAuth Bridge tersimpan · Memakai API Key (.env)";
  }
  if (status?.proConnected) return "OAuth Bridge Proxy Aktif · Prioritas Utama";
  if (status?.detected) return "Kredensial OAuth terdeteksi · 1-Klik Hubungkan";
  return "Gunakan Claude Pro via OAuth Bridge Proxy";
}

function cardBadge(status: ClaudeStatus | null): { text: string; state: PluginState } {
  if (status?.proConnected && status.activeAuthSource === "api_key") return { text: "API key", state: "attention" };
  if (status?.proConnected) return { text: "Terhubung", state: "connected" };
  if (status?.detected) return { text: "Terdeteksi", state: "attention" };
  return { text: "Hubungkan", state: "off" };
}

function ClaudeCard({
  status,
  onOpen,
}: {
  readonly status: ClaudeStatus | null;
  readonly onOpen: () => void;
}) {
  const badge = cardBadge(status);
  return (
    <PluginRow logo={<ClaudeLogo />} name="Claude Pro" detail={cardSubtitle(status)} onClick={onOpen} label="Claude Pro Integration"
      state={badge.state} stateLabel={badge.text} />
  );
}

function ModalTabs({
  tab,
  setTab,
  modelCount,
}: {
  readonly tab: "models" | "auth";
  readonly setTab: (t: "models" | "auth") => void;
  readonly modelCount: number;
}) {
  return (
    <div className="flex border-b border-border/70 mb-4 text-xs font-medium">
      <button
        type="button"
        onClick={() => setTab("models")}
        className={cn(
          "pb-2 px-3 border-b-2 transition-colors",
          tab === "models"
            ? "border-[var(--brand-viper)] text-[var(--brand-viper)] font-semibold"
            : "border-transparent text-muted-foreground hover:text-foreground"
        )}
      >
        Model Tersedia ({modelCount})
      </button>
      <button
        type="button"
        onClick={() => setTab("auth")}
        className={cn(
          "pb-2 px-3 border-b-2 transition-colors",
          tab === "auth"
            ? "border-[var(--brand-viper)] text-[var(--brand-viper)] font-semibold"
            : "border-transparent text-muted-foreground hover:text-foreground"
        )}
      >
        Otorisasi & Akun Baru
      </button>
    </div>
  );
}

function notifyModelChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("viper:model-changed"));
  }
}

function useClaudeModalState(open: boolean) {
  const [status, setStatus] = React.useState<ClaudeStatus | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [tab, setTab] = React.useState<"models" | "auth">("models");

  React.useEffect(() => {
    if (!open) return;
    let live = true;
    void claudeApi.status().then((res) => {
      if (live && res.ok) {
        setStatus(res.data);
        if (!res.data.proConnected && !res.data.detected) setTab("auth");
      }
    });
    return () => { live = false; };
  }, [open]);

  const [error, setError] = React.useState<string | null>(null);

  const handleConnectPro = async (tokenOrCode?: string, mode?: ClaudeAuthMode) => {
    setBusy(true); setError(null);
    try {
      const res = await claudeApi.connectPro(tokenOrCode, mode);
      if (res.ok) { setStatus(res.data); setTab("models"); notifyModelChanged(); }
      else setError(res.message || "Gagal menghubungkan Claude Pro.");
    } finally { setBusy(false); }
  };

  const handleSwitchAuth = async (mode: ClaudeAuthMode) => {
    setBusy(true); setError(null);
    try {
      const res = await claudeApi.switchAuth(mode);
      if (res.ok) { setStatus(res.data); notifyModelChanged(); }
      else setError(res.message || "Gagal mengganti sumber autentikasi.");
    } finally { setBusy(false); }
  };

  const handleDisconnect = async () => {
    setBusy(true); setError(null);
    try {
      const res = await claudeApi.disconnect();
      if (res.ok) { setStatus(res.data); setTab("auth"); notifyModelChanged(); }
      else setError(res.message || "Gagal memutuskan koneksi Claude Pro.");
    } finally { setBusy(false); }
  };

  const handleActivateModel = async (model: string) => {
    setBusy(true); setError(null);
    try {
      const pick = await claudeApi.activateModel(model);
      if (!pick.ok) { setError(pick.message || "Gagal mengaktifkan model Claude."); return; }
      const res = await claudeApi.status();
      if (res.ok) setStatus(res.data);
      notifyModelChanged();
    } finally { setBusy(false); }
  };

  return { status, busy, error, tab, setTab, handleConnectPro, handleSwitchAuth, handleDisconnect, handleActivateModel };
}

export function ClaudeCodeModal({ open, onClose }: { readonly open: boolean; readonly onClose: () => void }) {
  const { status, busy, error, tab, setTab, handleConnectPro, handleSwitchAuth, handleDisconnect, handleActivateModel } =
    useClaudeModalState(open);

  if (!status && !busy) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Claude Pro (OAuth Bridge Proxy)"
      description="Hubungkan akun Claude Pro melalui OAuth Bridge Proxy lokal dan kelola prioritas terhadap API Key (.env)."
      closeLabel="Tutup"
      className="max-h-[calc(100dvh-2rem)] max-w-lg overflow-y-auto"
    >
      <div className="py-1">
        <ModalTabs tab={tab} setTab={setTab} modelCount={status?.models?.length ?? 5} />
        {error ? <p role="alert" className="mb-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">{error}</p> : null}
        {tab === "models" && status ? (
          <ModelListView
            status={status}
            busy={busy}
            onActivateModel={handleActivateModel}
            onSwitchAuth={handleSwitchAuth}
            onDisconnect={handleDisconnect}
          />
        ) : status ? (
          <OAuthConnectView status={status} busy={busy} onConnectPro={handleConnectPro} />
        ) : null}
      </div>
    </Modal>
  );
}

export function ClaudeCodePlugin({ defaultOpen = false }: { readonly defaultOpen?: boolean } = {}) {
  const [status, setStatus] = React.useState<ClaudeStatus | null>(null);
  const [open, setOpen] = React.useState(defaultOpen);
  const [deepseekReady, setDeepseekReady] = React.useState(false);
  const [openaiReady, setOpenaiReady] = React.useState(false);
  const [reload, setReload] = React.useState(0);

  React.useEffect(() => {
    let live = true;
    void claudeApi.status().then((res) => { if (live && res.ok) setStatus(res.data); });
    void accountApi.load().then((res) => {
      if (!live || !res.ok) return;
      const state = res.data.model.keys.deepseek;
      setDeepseekReady(state === "environment" || state === "saved");
      const openai = res.data.model.keys.openai;
      setOpenaiReady(openai === "environment" || openai === "saved");
    });
    return () => { live = false; };
  }, [open, reload]);

  return (
    <PluginGroup title="Akun model AI" description="Pakai langganan model Anda sendiri langsung dari Viper.">
      <PluginList>
        <ClaudeCard status={status} onOpen={() => setOpen(true)} />
        <AntigravityPlugin />
        <ChatGptPlugin />
        <ChatGPTPlugin configured={openaiReady} onSaved={() => setReload((n) => n + 1)} />
        <DeepSeekPlugin configured={deepseekReady} onSaved={() => setReload((n) => n + 1)} />
      </PluginList>
      <ClaudeCodeModal open={open} onClose={() => setOpen(false)} />
    </PluginGroup>
  );
}
