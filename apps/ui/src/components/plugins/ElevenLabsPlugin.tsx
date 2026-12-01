"use client";

import * as React from "react";
import { AudioLines, Loader2, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { elevenLabsApi, type ElevenLabsStatus } from "@/lib/plugins/elevenlabs-api";
import { PluginBadge, PluginCard, PluginSkeleton } from "./plugin-ui";
import { dangerGhostClass, Field, FormFooter, FormStatus, SecretInput } from "@/components/ui/form";

/** Settings → Plugins: ElevenLabs API key configuration card + setup dialog. */
export function ElevenLabsPlugin() {
  const [status, setStatus] = React.useState<ElevenLabsStatus | null | "failed">(null);
  const [open, setOpen] = React.useState(false);

  React.useEffect(() => {
    let live = true;
    void elevenLabsApi.status().then((res) => { if (live) setStatus(res.ok ? res.data : "failed"); });
    return () => { live = false; };
  }, []);

  if (status === null) return <PluginSkeleton />;
  if (status === "failed") return <PluginCard icon={<AudioLines />} name="ElevenLabs" detail="Gagal memuat status ElevenLabs." />;
  return (
    <>
      <PluginCard icon={<AudioLines />} name="ElevenLabs"
        badge={<PluginBadge tone={status.connected ? "on" : "off"}>{status.connected ? "Aktif" : "Belum terhubung"}</PluginBadge>}
        detail={status.connected ? `API key ${status.keyHint} (${status.source === "env" ? "dari env" : "tersimpan"})` : "Narasi audio (text-to-speech) untuk video dan media"}
        action={<Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}><Settings2 className="size-3.5" />{status.connected ? "Kelola" : "Hubungkan"}</Button>} />
      <Modal open={open} onClose={() => setOpen(false)} title="Pengaturan ElevenLabs" description="Kredensial disimpan terenkripsi di server Viper ini."
        closeLabel="Tutup" className="max-h-[calc(100dvh-2rem)] max-w-md overflow-y-auto">
        <ElevenLabsForm status={status} onUpdated={setStatus} onDone={() => setOpen(false)} />
      </Modal>
    </>
  );
}

function ElevenLabsForm({ status, onUpdated, onDone }: {
  readonly status: ElevenLabsStatus; readonly onUpdated: (s: ElevenLabsStatus) => void; readonly onDone: () => void;
}) {
  const [apiKey, setApiKey] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setMsg(null);
    try { await fn(); } finally { setBusy(false); }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const res = await elevenLabsApi.save({ apiKey });
      if (res.ok) { onUpdated(res.data); setMsg({ ok: true, text: "API key ElevenLabs tersimpan." }); }
      else setMsg({ ok: false, text: res.message || "Gagal menyimpan." });
    });
  };

  const handleDisconnect = () => void run(async () => {
    const res = await elevenLabsApi.disconnect();
    if (res.ok) { onUpdated(res.data); onDone(); }
    else setMsg({ ok: false, text: res.message || "Gagal memutuskan." });
  });

  // SecretInput has no `required`; an empty key on first connect is blocked here like the native check did.
  const missingKey = !status.connected && apiKey === "";
  return (
    <form onSubmit={handleSave} className="space-y-5 pt-2">
      <Field id="elevenlabs-api-key" label="API Key ElevenLabs" hint="Dapatkan di elevenlabs.io → Profile → API Key.">
        <SecretInput id="elevenlabs-api-key" token value={apiKey} onChange={setApiKey}
          placeholder={status.connected ? "Kosongkan bila tidak diganti" : "Masukkan API key (berawalan sk_…)"} />
      </Field>
      {msg ? <FormStatus tone={msg.ok ? "ok" : "error"}>{msg.text}</FormStatus> : null}
      <FormFooter start={status.connected && status.source === "saved" ? (
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={handleDisconnect} className={dangerGhostClass}>Putuskan</Button>
      ) : undefined}>
        <Button type="submit" size="sm" disabled={busy || missingKey} className="min-w-20">
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : null} Simpan
        </Button>
      </FormFooter>
    </form>
  );
}