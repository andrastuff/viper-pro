"use client";

import * as React from "react";
import { AudioLines, Loader2, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { elevenLabsApi, type ElevenLabsStatus } from "@/lib/plugins/elevenlabs-api";
import { cn } from "@/lib/utils";

const fieldCls = "w-full rounded-xl border border-border bg-background px-3 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-[var(--brand-viper)]/30";

/** Settings → Plugins: ElevenLabs API key configuration card + setup dialog. */
export function ElevenLabsPlugin() {
  const [status, setStatus] = React.useState<ElevenLabsStatus | null | "failed">(null);
  const [open, setOpen] = React.useState(false);

  React.useEffect(() => {
    let live = true;
    void elevenLabsApi.status().then((res) => { if (live) setStatus(res.ok ? res.data : "failed"); });
    return () => { live = false; };
  }, []);

  return (
    <div className="mt-6">
      <div className="mb-3">
        <div className="text-sm font-semibold">Suara (ElevenLabs)</div>
        <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
          Simpan API key ElevenLabs agar Viper bisa membuat narasi audio (text-to-speech) untuk video atau media.
        </p>
      </div>
      {status === null ? <div className="h-16 animate-pulse rounded-2xl bg-muted/50" /> : null}
      {status === "failed" ? <p className="rounded-2xl border border-border p-4 text-xs text-muted-foreground">Gagal memuat status ElevenLabs.</p> : null}
      {status && status !== "failed" ? <ElevenLabsCard status={status} onOpen={() => setOpen(true)} /> : null}
      {status && status !== "failed" ? (
        <Modal open={open} onClose={() => setOpen(false)} title="Pengaturan ElevenLabs"
          description="Kredensial disimpan terenkripsi di server Viper ini."
          closeLabel="Tutup" className="max-h-[calc(100dvh-2rem)] max-w-md overflow-y-auto">
          <ElevenLabsForm status={status} onUpdated={setStatus} onDone={() => setOpen(false)} />
        </Modal>
      ) : null}
    </div>
  );
}

function ElevenLabsCard({ status, onOpen }: { readonly status: ElevenLabsStatus; readonly onOpen: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl border border-border/70 p-3">
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted/60 text-foreground">
          <AudioLines className="size-5" />
        </span>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold">ElevenLabs</span>
            <span className={cn("rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase",
              status.connected
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "border-border bg-muted text-muted-foreground")}>
              {status.connected ? "Aktif" : "Belum Terhubung"}
            </span>
          </div>
          <p className="truncate text-xs text-muted-foreground">
            {status.connected ? `API key ${status.keyHint} (${status.source === "env" ? "dari env" : "tersimpan"})` : "Atur API key ElevenLabs"}
          </p>
        </div>
      </div>
      <Button type="button" size="sm" variant="outline" onClick={onOpen} className="shrink-0 gap-1.5 text-xs">
        <Settings2 className="size-3.5" />
        <span>{status.connected ? "Kelola" : "Hubungkan"}</span>
      </Button>
    </div>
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

  return (
    <form onSubmit={handleSave} className="space-y-3 pt-1 text-xs">
      <div>
        <label htmlFor="elevenlabs-api-key" className="mb-1 block font-semibold">API Key ElevenLabs</label>
        <input id="elevenlabs-api-key" type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)}
          placeholder={status.connected ? "Kosongkan bila tidak diganti" : "Masukkan API key (berawalan sk_…)"} className={fieldCls}
          required={!status.connected} />
        <p className="mt-1 text-[11px] text-muted-foreground">Dapatkan di elevenlabs.io → Profile → API Key.</p>
      </div>
      {msg ? <p role="status" className={msg.ok ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"}>{msg.text}</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        {status.connected && status.source === "saved" ? (
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={handleDisconnect} className="text-destructive">Putuskan</Button>
        ) : <span />}
        <Button type="submit" size="sm" disabled={busy} className="gap-1">
          {busy ? <Loader2 className="size-3 animate-spin" /> : null} Simpan
        </Button>
      </div>
    </form>
  );
}