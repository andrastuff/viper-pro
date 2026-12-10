"use client";

import * as React from "react";
import { Modal } from "@/components/ui/modal";
import { claudeApi, type ClaudeAuthMode, type ClaudeStatus } from "@/lib/plugins/claude-api";
import { FormStatus } from "@/components/ui/form";
import { ClaudeLogo } from "./BrandIcons";
import { ModelListView, OAuthConnectView } from "./ClaudeProConnectView";
import { AntigravityPlugin } from "./AntigravityPlugin";
import { ChatGptPlugin } from "./ChatGptPlugin";
import { ModelBridgeTabs } from "./ModelBridgeTabs";
import { BridgeCard, type BridgeTone } from "./ModelBridgeParts";

function cardSubtitle(status: ClaudeStatus | null): string {
  if (status?.proConnected && status.activeAuthSource === "api_key") {
    return "OAuth Bridge tersimpan · Memakai API Key (.env)";
  }
  if (status?.proConnected) return "OAuth Bridge Proxy Aktif · Prioritas Utama";
  if (status?.detected) return "Kredensial OAuth terdeteksi · 1-Klik Hubungkan";
  return "Gunakan Claude Pro via OAuth Bridge Proxy";
}

function cardBadge(status: ClaudeStatus | null): { readonly text: string; readonly tone: BridgeTone } {
  if (status?.proConnected && status.activeAuthSource === "api_key") return { text: "API Key", tone: "warn" };
  if (status?.proConnected) return { text: "Aktif", tone: "ok" };
  if (status?.detected) return { text: "Terdeteksi", tone: "brand" };
  return { text: "Belum Terhubung", tone: "idle" };
}

function ClaudeCard({ status, onOpen }: { readonly status: ClaudeStatus | null; readonly onOpen: () => void }) {
  return (
    <BridgeCard icon={<ClaudeLogo className="size-5 shrink-0" />} name="Claude Pro"
      badge={cardBadge(status)} detail={cardSubtitle(status)} action={status?.proConnected ? "Kelola" : "Hubungkan"} onOpen={onOpen} />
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

  return { status, busy, error, tab, setTab, handleConnectPro, handleSwitchAuth, handleDisconnect };
}

function useNotifyConnected(connected: boolean, open: boolean, onConnected?: () => void) {
  const prev = React.useRef(false);
  React.useEffect(() => {
    if (connected && !prev.current && open) onConnected?.();
    prev.current = connected;
  }, [connected, open, onConnected]);
}

function ClaudeModalContent({ status, busy, error, tab, setTab, handleConnectPro, handleSwitchAuth, handleDisconnect }: {
  readonly status: ClaudeStatus | null; readonly busy: boolean; readonly error: string | null;
  readonly tab: "models" | "auth"; readonly setTab: (tab: "models" | "auth") => void;
  readonly handleConnectPro: (tokenOrCode?: string, mode?: ClaudeAuthMode) => Promise<void>;
  readonly handleSwitchAuth: (mode: ClaudeAuthMode) => Promise<void>;
  readonly handleDisconnect: () => Promise<void>;
}) {
  return (
    <div className="space-y-5 pt-2">
      <ModelBridgeTabs tab={tab} setTab={setTab} modelsLabel={`Model Tersedia (${status?.models?.length ?? 0})`} authLabel="Otorisasi & Akun Baru" />
      {error ? <FormStatus tone="error">{error}</FormStatus> : null}
      {tab === "models" && status ? (
        <ModelListView status={status} busy={busy} onSwitchAuth={handleSwitchAuth} onDisconnect={handleDisconnect} />
      ) : status ? (
        <OAuthConnectView status={status} busy={busy} onConnectPro={handleConnectPro} />
      ) : null}
    </div>
  );
}

export function ClaudeCodeModal({ open, onClose, onConnected }: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onConnected?: () => void;
}) {
  const state = useClaudeModalState(open);
  useNotifyConnected(Boolean(state.status?.proConnected), open, onConnected);

  if (!state.status && !state.busy) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Claude Pro (OAuth Bridge Proxy)"
      description="Hubungkan akun Claude Pro melalui OAuth Bridge Proxy lokal dan kelola prioritas terhadap API Key (.env)."
      closeLabel="Tutup"
      className="max-h-[calc(100dvh-2rem)] max-w-lg overflow-y-auto"
    >
      <ClaudeModalContent {...state} />
    </Modal>
  );
}

export function ClaudeCodePlugin({ defaultOpen = false }: { readonly defaultOpen?: boolean } = {}) {
  const [status, setStatus] = React.useState<ClaudeStatus | null>(null);
  const [open, setOpen] = React.useState(defaultOpen);

  React.useEffect(() => {
    let live = true;
    void claudeApi.status().then((res) => { if (live && res.ok) setStatus(res.data); });
    return () => { live = false; };
  }, [open]);

  // Cards only: the "Model AI & suara" group in PluginsSection lays them out with the other plugins.
  return (
    <>
      <ClaudeCard status={status} onOpen={() => setOpen(true)} />
      <AntigravityPlugin />
      <ChatGptPlugin />
      <ClaudeCodeModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}
