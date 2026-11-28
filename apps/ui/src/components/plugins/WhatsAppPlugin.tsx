"use client";

import * as React from "react";
import { CheckCircle2, Loader2, Play, QrCode, RefreshCw, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useI18n } from "@/lib/i18n";
import { WhatsAppLogo } from "./BrandIcons";
import { PluginRow, type PluginState } from "./plugin-ui";

interface WhatsAppStatus {
  readonly connected: boolean;
  readonly bridgeOnline: boolean;
  readonly hasSession: boolean;
  readonly groupId: string | null;
  readonly dryRun: boolean;
  readonly uptimeSec: number | null;
  readonly qr: string | null;
}

async function fetchStatus(): Promise<WhatsAppStatus | null> {
  try {
    const res = await fetch("/api/integrations/whatsapp", { cache: "no-store" });
    if (!res.ok) return null;
    const json = (await res.json()) as WhatsAppStatus & { ok?: boolean };
    return json.ok ? json : null;
  } catch {
    return null;
  }
}

async function postAction(action: "start_bridge" | "start_qr"): Promise<boolean> {
  try {
    const res = await fetch("/api/integrations/whatsapp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

function cardMeta(status: WhatsAppStatus | null, id: boolean): {
  readonly detail: string;
  readonly state: PluginState;
  readonly stateLabel: string;
} {
  if (status?.connected) {
    return {
      detail: id ? "WhatsApp Bridge Aktif · 127.0.0.1:4789" : "WhatsApp Bridge Active · 127.0.0.1:4789",
      state: "connected",
      stateLabel: id ? "Terhubung" : "Connected",
    };
  }
  if (status?.hasSession) {
    return {
      detail: id ? "Sesi tersimpan · Bridge belum aktif" : "Session saved · Bridge offline",
      state: "attention",
      stateLabel: "Offline",
    };
  }
  return {
    detail: id ? "Hubungkan WhatsApp untuk tugas & laporan via chat" : "Connect WhatsApp for tasks & reports via chat",
    state: "off",
    stateLabel: id ? "Hubungkan" : "Connect",
  };
}

function formatUptime(sec: number | null, id: boolean): string {
  if (sec === null) return "-";
  if (sec < 60) return `${sec}s`;
  const mins = Math.floor(sec / 60);
  if (mins < 60) return id ? `${mins} menit` : `${mins}m`;
  const hrs = Math.floor(mins / 60);
  return id ? `${hrs} jam ${mins % 60} menit` : `${hrs}h ${mins % 60}m`;
}

export function WhatsAppRow() {
  const { locale } = useI18n();
  const id = locale === "id";
  const [status, setStatus] = React.useState<WhatsAppStatus | null>(null);
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  const reload = React.useCallback(async () => {
    setBusy(true);
    const next = await fetchStatus();
    if (next) setStatus(next);
    setBusy(false);
  }, []);

  React.useEffect(() => {
    void fetchStatus().then((next) => { if (next) setStatus(next); });
  }, []);

  const startBridge = async () => {
    setBusy(true);
    await postAction("start_bridge");
    await new Promise((r) => setTimeout(r, 1800));
    const next = await fetchStatus();
    if (next) setStatus(next);
    setBusy(false);
  };

  const startQr = async () => {
    setBusy(true);
    await postAction("start_qr");
    await new Promise((r) => setTimeout(r, 2000));
    const next = await fetchStatus();
    if (next) setStatus(next);
    setBusy(false);
  };

  const meta = cardMeta(status, id);
  return (
    <>
      <PluginRow
        logo={<WhatsAppLogo />}
        name="WhatsApp"
        detail={meta.detail}
        state={meta.state}
        stateLabel={meta.stateLabel}
        label={`WhatsApp: ${meta.detail}`}
        onClick={() => {
          setOpen(true);
          void reload();
        }}
      />
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="WhatsApp Bridge"
        description={id
          ? "Hubungkan sesi WhatsApp lokal agar Viper bisa membaca, merespons, dan menjalankan tugas dari WhatsApp."
          : "Connect your local WhatsApp session so Viper can read, reply, and run tasks from WhatsApp."}
        closeLabel={id ? "Tutup" : "Close"}
        className="max-h-[calc(100dvh-2rem)] max-w-lg overflow-y-auto"
      >
        <div className="space-y-4 py-1">
          {status?.connected ? (
            <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs text-emerald-800 dark:text-emerald-300">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>{id ? "WhatsApp Bridge Terhubung & Siap" : "WhatsApp Bridge Connected & Ready"}</span>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed opacity-90">
                {id
                  ? "Bridge berjalan di http://127.0.0.1:4789 dan terhubung ke akun WhatsApp Anda."
                  : "Bridge is running on http://127.0.0.1:4789 and linked to your WhatsApp account."}
              </p>
            </div>
          ) : (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-800 dark:text-amber-300">
              <div className="font-semibold">
                {status?.hasSession
                  ? (id ? "Sesi tersimpan, tetapi Bridge belum aktif" : "Session saved, but Bridge is offline")
                  : (id ? "WhatsApp belum terhubung" : "WhatsApp is not connected yet")}
              </div>
              <p className="mt-1 text-[11px] leading-relaxed opacity-90">
                {status?.hasSession
                  ? (id ? "Klik Nyalakan Bridge di bawah untuk mengaktifkan koneksi WhatsApp." : "Click Start Bridge below to activate your WhatsApp connection.")
                  : (id ? "Klik Mulai QR Login lalu scan QR dari perangkat WhatsApp Anda." : "Click Start QR Login and scan the QR code from your WhatsApp device.")}
              </p>
            </div>
          )}

          <div className="space-y-2 rounded-2xl border border-border/70 bg-muted/25 p-3.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">{id ? "Endpoint Bridge" : "Bridge Endpoint"}</span>
              <span className="font-mono text-[11px] text-foreground">http://127.0.0.1:4789</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">{id ? "Sesi Lokal" : "Local Session"}</span>
              <span className="font-medium text-foreground">
                {status?.hasSession ? (id ? "Tersedia" : "Available") : (id ? "Belum ada" : "None")}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Uptime</span>
              <span className="font-medium text-foreground">{formatUptime(status?.uptimeSec ?? null, id)}</span>
            </div>
          </div>

          {status?.qr && !status.connected ? (
            <div className="space-y-1.5 rounded-2xl border border-border/70 bg-background p-3.5 text-xs">
              <span className="font-semibold text-foreground">{id ? "Token QR Siap Dipindai" : "QR Token Ready"}</span>
              <p className="break-all font-mono text-[10.5px] text-muted-foreground">{status.qr}</p>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">
            <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
              <ShieldCheck className="size-3.5 text-emerald-500" />
              {id ? "Sesi tersimpan lokal di perangkat" : "Session stored locally on device"}
            </span>
            <div className="flex items-center gap-2">
              {!status?.bridgeOnline ? (
                <Button type="button" size="sm" disabled={busy} onClick={() => void startBridge()}
                  className="h-8 gap-1.5 rounded-xl bg-[var(--brand-viper)] text-xs text-white hover:brightness-110">
                  {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
                  {id ? "Nyalakan Bridge" : "Start Bridge"}
                </Button>
              ) : null}
              {!status?.hasSession ? (
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void startQr()} className="h-8 gap-1.5 rounded-xl text-xs">
                  <QrCode className="size-3.5" />
                  {id ? "Mulai QR Login" : "Start QR Login"}
                </Button>
              ) : null}
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void reload()} className="h-8 gap-1.5 rounded-xl text-xs">
                <RefreshCw className={busy ? "size-3.5 animate-spin" : "size-3.5"} />
                {id ? "Muat Ulang" : "Refresh"}
              </Button>
            </div>
          </div>
        </div>
      </Modal>
    </>
  );
}
