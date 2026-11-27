"use client";

import * as React from "react";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { antigravityApi, type AntigravityStatus } from "@/lib/plugins/antigravity-api";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

function connectError(code: string, id: boolean) {
  if (code === "LOCAL_ONLY") return id ? "Hubungkan dari browser pada mesin server Viper." : "Connect from a browser on the Viper server machine.";
  return id ? "Gagal menghubungkan. Pastikan Antigravity terpasang dan sudah login pada mesin server." : "Connection failed. Ensure Antigravity is installed and signed in on the server.";
}

function actionLabel(busy: boolean, connected: boolean, labels: ReturnType<typeof pluginCopy>) {
  if (busy) return "…";
  return connected ? labels.disconnect : labels.connect;
}

function useAntigravity(id: boolean) {
  const [status, setStatus] = React.useState<AntigravityStatus | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  React.useEffect(() => {
    let active = true;
    void antigravityApi.status().then(result => {
      if (!active) return;
      if (result.ok) setStatus(result.data);
      else setError(id ? "Hanya owner yang dapat mengelola koneksi ini." : "Only the owner can manage this connection.");
    });
    return () => { active = false; };
  }, [id]);
  const change = async () => {
    setBusy(true); setError("");
    const result = status?.credentialSaved ? await antigravityApi.disconnect() : await antigravityApi.connect();
    if (result.ok) { setStatus(result.data); window.dispatchEvent(new Event("viper:model-changed")); }
    else setError(connectError(result.code, id));
    setBusy(false);
  };
  return { status, busy, error, change };
}

export function AntigravityPlugin() {
  const { locale } = useI18n();
  const id = locale === "id";
  const { status, busy, error, change } = useAntigravity(id);
  const labels = pluginCopy(id);
  const [open, setOpen] = React.useState(false);
  const connected = Boolean(status?.credentialSaved);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label="Antigravity Google AI Integration"
        className="group flex w-full items-center gap-3 rounded-2xl border border-border/70 p-3 text-left transition-colors hover:border-input hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--brand-viper)]/15">
        <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-background shadow-xs ring-1 ring-border/60">
          <Sparkles className="size-6 text-violet-500" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">Antigravity · Google AI</span>
          <span className="block truncate text-xs text-muted-foreground">{connected ? labels.connected : labels.subtitle}</span>
        </span>
        <span aria-hidden className={cn("rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider",
          connected ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" : "border-border/60 bg-muted/60 text-muted-foreground group-hover:bg-background")}>
          {connected ? labels.active : labels.connect}
        </span>
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Antigravity · Google AI" description={labels.description}
        closeLabel={labels.close} className="max-h-[calc(100dvh-2rem)] max-w-lg overflow-y-auto">
        <p className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-xs leading-5 text-amber-800 dark:text-amber-300">{labels.warning}</p>
        {error ? <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">{error}</p> : null}
        {connected ? <p className="text-sm text-emerald-600">{labels.connected}</p> : null}
        <div className="flex justify-end"><Button type="button" variant={connected ? "outline" : "default"} size="sm"
          disabled={busy || !status} onClick={() => void change()}>{actionLabel(busy, connected, labels)}</Button></div>
      </Modal>
    </>
  );
}

function pluginCopy(id: boolean) {
  return id ? { description: "Gunakan sesi Antigravity lokal sebagai model Viper. Hanya akun owner pada mesin ini yang dapat menghubungkan.",
    warning: "Integrasi tidak resmi; Google dapat mengubah akses atau membatasi akun.", connect: "Hubungkan", disconnect: "Putuskan",
    connected: "Terhubung. Pilih model di pengaturan atau chat.", subtitle: "Gunakan sesi Antigravity lokal", active: "Aktif", close: "Tutup" }
    : { description: "Use a local Antigravity session as a Viper model. Only the owner on this machine can connect.",
      warning: "Unofficial integration; Google may change access or restrict the account.", connect: "Connect", disconnect: "Disconnect",
      connected: "Connected. Select a model in settings or chat.", subtitle: "Use a local Antigravity session", active: "Active", close: "Close" };
}
