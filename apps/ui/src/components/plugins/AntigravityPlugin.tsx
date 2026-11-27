"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { antigravityApi, type AntigravityStatus } from "@/lib/plugins/antigravity-api";
import { useI18n } from "@/lib/i18n";
import { AntigravityLogo } from "./BrandIcons";
import { PluginRow } from "./plugin-ui";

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
      <PluginRow logo={<AntigravityLogo />} name="Antigravity · Google AI" detail={connected ? labels.connected : labels.subtitle}
        onClick={() => setOpen(true)} label="Antigravity Google AI Integration"
        state={connected ? "connected" : "off"} stateLabel={connected ? labels.active : labels.connect} />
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
