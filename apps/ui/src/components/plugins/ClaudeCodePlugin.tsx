"use client";

import * as React from "react";
import { Modal } from "@/components/ui/modal";
import { claudeApi, type ClaudeAuthMode, type ClaudeStatus } from "@/lib/plugins/claude-api";
import { cn } from "@/lib/utils";
import { ClaudeLogo } from "./BrandIcons";
import { ModelListView, OAuthConnectView } from "./ClaudeProConnectView";
import { AntigravityPlugin } from "./AntigravityPlugin";
import { ChatGptPlugin } from "./ChatGptPlugin";

function cardSubtitle(status: ClaudeStatus | null): string {
  if (status?.proConnected && status.activeAuthSource === "api_key") {
    return "OAuth Bridge tersimpan · Memakai API Key (.env)";
  }
  if (status?.proConnected) return "OAuth Bridge Proxy Aktif · Prioritas Utama";
  if (status?.detected) return "Kredensial OAuth terdeteksi · 1-Klik Hubungkan";
  return "Gunakan Claude Pro via OAuth Bridge Proxy";
}

function cardBadge(status: ClaudeStatus | null) {
  if (status?.proConnected && status.activeAuthSource === "api_key") {
    return { text: "API Key", className: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300" };
  }
  if (status?.proConnected) {
    return { text: "Aktif", className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" };
  }
  if (status?.detected) {
    return { text: "Terdeteksi", className: "border-[var(--brand-viper)]/40 bg-[var(--brand-viper)]/10 text-[var(--brand-viper)] font-medium" };
  }
  return { text: "Hubungkan", className: "border-border/60 bg-muted/60 text-muted-foreground group-hover:bg-background" };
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
    <button
      type="button"
      onClick={onOpen}
      aria-label="Claude Pro Integration"
      className="group flex w-full items-center gap-3 rounded-2xl border border-border/70 p-3 text-left transition-colors hover:border-input hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--brand-viper)]/15"
    >
      <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-background shadow-xs ring-1 ring-border/60">
        <ClaudeLogo className="size-6 shrink-0" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">Claude Pro</span>
        <span className="block truncate text-xs text-muted-foreground">
          {cardSubtitle(status)}
        </span>
      </span>
      <span
        aria-hidden
        className={cn("rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider", badge.className)}
      >
        {badge.text}
      </span>
    </button>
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

  React.useEffect(() => {
    let live = true;
    void claudeApi.status().then((res) => { if (live && res.ok) setStatus(res.data); });
    return () => { live = false; };
  }, [open]);

  return (
    <div className="mt-6">
      <div className="mb-3">
        <div className="text-sm font-semibold">Model Bridge (OAuth)</div>
        <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
          Hubungkan akun model untuk digunakan langsung oleh Viper.
        </p>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2">
        <li><ClaudeCard status={status} onOpen={() => setOpen(true)} /></li>
        <li><AntigravityPlugin /></li>
        <li><ChatGptPlugin /></li>
      </ul>
      <ClaudeCodeModal open={open} onClose={() => setOpen(false)} />
    </div>
  );
}
