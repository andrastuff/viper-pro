"use client";

import * as React from "react";
import { Cpu, ExternalLink, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { dangerGhostClass, Field, fieldClass, FormFooter, FormGroup, FormGroups, FormStatus, TextInput } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { chatGptApi, type ChatGptStatus } from "@/lib/plugins/chatgpt-api";
import { ModelBridgeTabs, type BridgeTab } from "./ModelBridgeTabs";
import { ChatGptModelsView } from "./ChatGptModelsView";
import { BridgeCard } from "./ModelBridgeParts";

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


type Connection = ReturnType<typeof useConnection>;

export function ChatGptModal({ open, onClose, onConnected }: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onConnected?: () => void;
}) {
  const [tab, setTab] = React.useState<BridgeTab>("auth");
  const connection = useConnection(open);
  const prevConnected = React.useRef(false);
  React.useEffect(() => {
    const nowConnected = Boolean(connection.status?.connected);
    if (nowConnected && !prevConnected.current && open) onConnected?.();
    prevConnected.current = nowConnected;
  }, [connection.status?.connected, open, onConnected]);

  return <ConnectionDialog open={open} onClose={onClose} connection={connection} tab={tab} setTab={setTab} />;
}

export function ChatGptPlugin() {
  const [open, setOpen] = React.useState(false);
  const [tab, setTab] = React.useState<BridgeTab>("auth");
  const connection = useConnection(open);
  const { status } = connection;
  const connected = Boolean(status?.connected);
  return (
    <>
      <BridgeCard icon={<Cpu className="size-5" />} name="ChatGPT plan"
        badge={connected ? { text: "Aktif", tone: "ok" } : { text: "Belum Terhubung", tone: "idle" }}
        detail={connected ? "Paket ChatGPT terhubung" : "Gunakan paket ChatGPT Anda"} action={connected ? "Kelola" : "Hubungkan"}
        onOpen={() => { setTab(status?.connected ? "models" : "auth"); setOpen(true); }} />
      <ConnectionDialog open={open} onClose={() => setOpen(false)} connection={connection} tab={tab} setTab={setTab} />
    </>
  );
}

function ConnectionDialog({ open, onClose, connection, tab, setTab }: {
  readonly open: boolean; readonly onClose: () => void; readonly connection: Connection;
  readonly tab: BridgeTab; readonly setTab: (tab: BridgeTab) => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title="ChatGPT plan"
      description="Gunakan paket ChatGPT Anda untuk permintaan model Viper; login dilakukan di browser pada mesin Viper."
      closeLabel="Tutup" className="max-h-[calc(100dvh-2rem)] max-w-lg overflow-y-auto">
      <div className="space-y-5 pt-2">
        <ModelBridgeTabs tab={tab} setTab={setTab} modelsLabel="Model Tersedia" authLabel="Otorisasi & Akun Baru" />
        {tab === "models" ? <ChatGptModelsView status={connection.status} /> : <AuthView connection={connection} />}
      </div>
    </Modal>
  );
}

function AuthView({ connection }: { readonly connection: Connection }) {
  const { status, error } = connection;
  return (
    <div className="space-y-5">
      <FormGroups>
        <FormGroup>
          <p className="text-xs leading-5 text-muted-foreground">Permintaan yang memenuhi syarat menggunakan kuota paket atau kredit ChatGPT Anda. Akses tergantung paket dan pengaturan akun.</p>
          <a href="https://chatgpt.com/settings/usage" target="_blank" rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-foreground underline-offset-2 hover:underline">
            Kelola penggunaan <ExternalLink className="size-3" />
          </a>
        </FormGroup>
        <WorkspacePicker connection={connection} />
      </FormGroups>
      <ConnectionMessages status={status} error={error} />
      <ConnectionFooter connection={connection} />
    </div>
  );
}

function WorkspacePicker({ connection }: { readonly connection: Connection }) {
  const { status, busy, select, label, setLabel } = connection;
  const hint = "Untuk memilih workspace Business lain, tambahkan workspace lalu pilih workspace di halaman OpenAI.";
  if (!status?.connections?.length) return <FormGroup><p className="text-xs leading-5 text-muted-foreground">{hint}</p></FormGroup>;
  return (
    <FormGroup>
      <Field id="chatgpt-workspace" label="Workspace ChatGPT">
        <select id="chatgpt-workspace" className={fieldClass} value={status.activeConnection}
          disabled={busy || status.attempt === "waiting"} onChange={event => void select(event.target.value)}>
          {status.connections.map(item => <option key={item.id} value={item.id}>{item.label}{item.connected ? "" : " (perlu login)"}</option>)}
        </select>
      </Field>
      <Field id="chatgpt-workspace-label" label="Nama untuk workspace baru (opsional)" hint={hint}>
        <TextInput id="chatgpt-workspace-label" value={label} maxLength={80} onChange={event => setLabel(event.target.value)} placeholder="Contoh: Business" />
      </Field>
    </FormGroup>
  );
}

function ConnectionMessages({ status, error }: { readonly status: ChatGptStatus | null; readonly error: string }) {
  return <>
    {status?.attempt === "waiting" ? <p role="status" className="flex items-center gap-2 text-[13px] text-muted-foreground">
      <Loader2 className="size-4 animate-spin" /> Selesaikan persetujuan di jendela ChatGPT.</p> : null}
    {status?.attempt === "failed" ? <FormStatus tone="error">Login gagal atau dibatalkan. Coba lagi.</FormStatus> : null}
    {status?.connected ? <FormStatus tone="ok">Paket ChatGPT terhubung{status.email ? ` sebagai ${status.email}` : ""}. Pilih model untuk menggunakannya.</FormStatus> : null}
    {error ? <FormStatus tone="error">{error}</FormStatus> : null}
  </>;
}

function ConnectionFooter({ connection }: { readonly connection: Connection }) {
  const { status, busy, acknowledge } = connection;
  if (status?.welcomePending) {
    return <FormFooter><Button type="button" size="sm" disabled={busy} onClick={() => void acknowledge()}>Paham</Button></FormFooter>;
  }
  const waiting = status?.attempt === "waiting";
  const locked = busy || !status || waiting;
  return status?.connected
    ? <FormFooter start={<Button type="button" variant="ghost" size="sm" disabled={locked}
      onClick={() => void connection.disconnect()} className={dangerGhostClass}>Putuskan</Button>}><SecondaryActions connection={connection} /></FormFooter>
    : <FormFooter><SecondaryActions connection={connection} />
      <Button type="button" size="sm" disabled={locked} onClick={() => void connection.connect()}>Continue with ChatGPT</Button></FormFooter>;
}

function SecondaryActions({ connection }: { readonly connection: Connection }) {
  const { status, busy, connect, cancel } = connection;
  const waiting = status?.attempt === "waiting";
  return <>
    {waiting ? <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void cancel()}>Batalkan login</Button> : null}
    {status?.connections?.length ? <Button type="button" size="sm" variant="outline" disabled={busy || waiting}
      onClick={() => void connect(true)}>Tambah workspace</Button> : null}
  </>;
}
