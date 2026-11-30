"use client";

import * as React from "react";
import { Cpu } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { chatGptApi, type ChatGptStatus } from "@/lib/plugins/chatgpt-api";
import { cn } from "@/lib/utils";
import { ModelBridgeTabs, type BridgeTab } from "./ModelBridgeTabs";
import { ChatGptModelsView } from "./ChatGptModelsView";

function useConnection(open: boolean) {
  const [status, setStatus] = React.useState<ChatGptStatus | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [label, setLabel] = React.useState("");
  React.useEffect(() => {
    let live = true;
    const refresh = async () => { const result = await chatGptApi.status(); if (live && result.ok) setStatus(result.data); };
    void refresh();
    const timer = open ? setInterval(() => void refresh(), 2000) : undefined;
    return () => { live = false; if (timer) clearInterval(timer); };
  }, [open]);
  React.useEffect(() => { if (status?.attempt === "connected") window.dispatchEvent(new Event("viper:model-changed")); }, [status?.attempt]);

  const connect = async (add = false) => {
    const popup = window.open("about:blank", "_blank");
    if (!popup) return setError("Izinkan pop-up untuk melanjutkan login ChatGPT.");
    popup.opener = null;
    setBusy(true); setError("");
    const result = await chatGptApi.connect(add, label);
    if (result.ok && safeAuthorizationUrl(result.data.url)) popup.location.replace(result.data.url);
    else { popup.close(); setError(result.ok ? "Alamat login tidak valid." : "Login gagal dimulai. Buka Viper dari mesin lokal dan coba lagi."); }
    setBusy(false);
  };
  const select = async (id: string) => {
    setBusy(true); setError("");
    const result = await chatGptApi.select(id);
    if (result.ok) {
      const next = await chatGptApi.status();
      if (next.ok) setStatus(next.data);
      window.dispatchEvent(new Event("viper:model-changed"));
    } else setError("Workspace belum dapat dipilih. Coba lagi.");
    setBusy(false);
  };
  const disconnect = async () => {
    setBusy(true); setError("");
    const result = await chatGptApi.disconnect();
    if (result.ok) {
      setStatus({ connected: false, attempt: "idle" }); window.dispatchEvent(new Event("viper:model-changed"));
      if (!result.data.revoked) setError("Koneksi lokal dihapus, tetapi pencabutan di OpenAI belum terkonfirmasi. Periksa pengaturan ChatGPT.");
    } else setError("Koneksi belum dapat diputus. Coba lagi.");
    setBusy(false);
  };
  const cancel = useCancelLogin(setStatus, setError, setBusy);
  const acknowledge = async () => {
    setBusy(true);
    const result = await chatGptApi.acknowledgeWelcome();
    if (result.ok) setStatus(current => current ? { ...current, welcomePending: false } : current);
    else setError("Tidak dapat menyimpan konfirmasi. Coba lagi.");
    setBusy(false);
  };
  return { status, busy, error, connect, disconnect, acknowledge, select, cancel, label, setLabel };
}

function useCancelLogin(setStatus: React.Dispatch<React.SetStateAction<ChatGptStatus | null>>,
  setError: React.Dispatch<React.SetStateAction<string>>, setBusy: React.Dispatch<React.SetStateAction<boolean>>) {
  return async () => {
    setBusy(true); setError("");
    const result = await chatGptApi.cancel();
    if (result.ok) {
      const next = await chatGptApi.status();
      if (next.ok) setStatus(next.data);
      else setError("Tidak dapat memuat status. Coba lagi.");
    } else setError("Percobaan login belum dapat dibatalkan. Coba lagi.");
    setBusy(false);
  };
}

function safeAuthorizationUrl(value: string) {
  try { const url = new URL(value); return url.protocol === "https:" && url.hostname === "auth.openai.com" && url.pathname === "/api/accounts/authorize"; }
  catch { return false; }
}

export function ChatGptPlugin() {
  const [open, setOpen] = React.useState(false);
  const [tab, setTab] = React.useState<BridgeTab>("auth");
  const connection = useConnection(open);
  const { status } = connection;
  const connected = Boolean(status?.connected);
  return (
    <>
      <button type="button" onClick={() => { setTab(status?.connected ? "models" : "auth"); setOpen(true); }} aria-label="ChatGPT plan integration"
        className="group flex w-full items-center gap-3 rounded-2xl border border-border/70 p-3 text-left transition-colors hover:border-input hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--brand-viper)]/15">
        <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-background shadow-xs ring-1 ring-border/60"><Cpu className="size-6" /></span>
        <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">ChatGPT plan</span>
          <span className="block truncate text-xs text-muted-foreground">{connected ? "Paket ChatGPT terhubung" : "Gunakan paket ChatGPT Anda"}</span></span>
        <span aria-hidden className={cn("rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider",
          connected ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600" : "border-border/60 bg-muted/60 text-muted-foreground")}>
          {connected ? "Aktif" : "Hubungkan"}</span>
      </button>
      <ConnectionDialog open={open} onClose={() => setOpen(false)} connection={connection} tab={tab} setTab={setTab} />
    </>
  );
}

function ConnectionDialog({ open, onClose, connection, tab, setTab }: {
  readonly open: boolean; readonly onClose: () => void; readonly connection: ReturnType<typeof useConnection>;
  readonly tab: BridgeTab; readonly setTab: (tab: BridgeTab) => void;
}) {
  const { status, busy, error, cancel } = connection;
  return (
      <Modal open={open} onClose={onClose} title="ChatGPT plan"
        description="Gunakan paket ChatGPT Anda untuk permintaan model Viper yang memenuhi syarat. Login dilakukan di browser pada mesin Viper."
        closeLabel="Tutup" className="max-h-[calc(100dvh-2rem)] max-w-lg overflow-y-auto">
        <div className="py-1"><ModelBridgeTabs tab={tab} setTab={setTab} modelsLabel="Model Tersedia" authLabel="Otorisasi & Akun Baru" />
        {tab === "models" ? <ChatGptModelsView status={status} /> : <div className="space-y-4 rounded-2xl border border-[var(--brand-viper)]/30 bg-[var(--brand-viper)]/5 p-4">
        <p className="text-xs leading-5 text-muted-foreground">Permintaan yang memenuhi syarat menggunakan kuota paket atau kredit ChatGPT Anda. Akses tergantung paket dan pengaturan akun.</p>
        <WorkspacePicker connection={connection} />
        <ConnectionMessages status={status} error={error} />
        {status?.attempt === "waiting" ? <Button type="button" size="sm" variant="outline" disabled={busy}
          onClick={() => void cancel()}>Batalkan login</Button> : null}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <a href="https://chatgpt.com/settings/usage" target="_blank" rel="noopener noreferrer" className="text-xs underline underline-offset-2">Kelola penggunaan</a>
          <ConnectionActions connection={connection} />
        </div>
        </div>}</div>
      </Modal>
  );
}

function ConnectionActions({ connection }: { readonly connection: ReturnType<typeof useConnection> }) {
  const { status, busy, connect, disconnect, acknowledge } = connection;
  if (status?.welcomePending) return <Button type="button" size="sm" disabled={busy} onClick={() => void acknowledge()}>Paham</Button>;
  return <div className="flex flex-wrap gap-2"><ConnectionButton connected={Boolean(status?.connected)}
    disabled={busy || !status || status.attempt === "waiting"} connect={() => connect()} disconnect={disconnect} />
    {status?.connections?.length ? <Button type="button" size="sm" variant="outline" disabled={busy || status.attempt === "waiting"}
      onClick={() => void connect(true)}>Tambah workspace</Button> : null}</div>;
}

function WorkspacePicker({ connection }: { readonly connection: ReturnType<typeof useConnection> }) {
  const { status, busy, select, label, setLabel } = connection;
  return <>
    {status?.connections?.length ? <label className="block text-sm">Workspace ChatGPT
      <select aria-label="Workspace ChatGPT" className="mt-1 block w-full rounded-md border border-input bg-background p-2"
        value={status.activeConnection} disabled={busy || status.attempt === "waiting"} onChange={event => void select(event.target.value)}>
        {status.connections.map(item => <option key={item.id} value={item.id}>{item.label}{item.connected ? "" : " (perlu login)"}</option>)}
      </select></label> : null}
    <p className="text-xs text-muted-foreground">Untuk memilih workspace Business lain, tambahkan workspace lalu pilih workspace di halaman OpenAI.</p>
    {status?.connections?.length ? <label className="block text-sm">Nama untuk workspace baru (opsional)
      <input className="mt-1 block w-full rounded-md border border-input bg-background p-2" value={label} maxLength={80}
        onChange={event => setLabel(event.target.value)} placeholder="Contoh: Business" /></label> : null}
  </>;
}

function ConnectionMessages({ status, error }: { readonly status: ChatGptStatus | null; readonly error: string }) {
  return <>
    {status?.attempt === "waiting" ? <p role="status" className="text-sm">Selesaikan persetujuan di jendela ChatGPT.</p> : null}
    {status?.attempt === "failed" ? <p role="alert" className="text-sm text-destructive">Login gagal atau dibatalkan. Coba lagi.</p> : null}
    {status?.connected ? <ConnectedStatus email={status.email} /> : null}
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
  </>;
}

function ConnectedStatus({ email }: { readonly email?: string | undefined }) {
  return <p role="status" className="text-sm text-emerald-600">Paket ChatGPT terhubung{email ? ` sebagai ${email}` : ""}. Pilih model untuk menggunakannya.</p>;
}

function ConnectionButton({ connected, disabled, connect, disconnect }: {
  readonly connected: boolean; readonly disabled: boolean; readonly connect: () => Promise<void>; readonly disconnect: () => Promise<void>;
}) {
  return <Button type="button" size="sm" variant={connected ? "outline" : "default"} disabled={disabled}
    onClick={() => void (connected ? disconnect() : connect())}>{connected ? "Putuskan" : "Continue with ChatGPT"}</Button>;
}
