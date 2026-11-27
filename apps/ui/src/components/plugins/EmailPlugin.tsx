"use client";

import * as React from "react";
import { Loader2, Mail, Send } from "lucide-react";
import { PluginGroup, PluginList, PluginRow, StateLabel } from "./plugin-ui";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { emailApi, type EmailStatus } from "@/lib/plugins/email-api";

const PRESETS = [
  { label: "Gmail (App Password)", host: "smtp.gmail.com", port: 465, secure: true },
  { label: "Outlook / 365", host: "smtp.office365.com", port: 587, secure: false },
  { label: "Custom SMTP", host: "", port: 587, secure: false },
] as const;

const fieldCls = "w-full rounded-xl border border-border bg-background px-3 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-[var(--brand-viper)]/30";

/** Settings → Plugins: Email SMTP configuration card + setup dialog. */
export function EmailPlugin() {
  const [status, setStatus] = React.useState<EmailStatus | null | "failed">(null);
  const [open, setOpen] = React.useState(false);

  React.useEffect(() => {
    let live = true;
    void emailApi.status().then((res) => { if (live) setStatus(res.ok ? res.data : "failed"); });
    return () => { live = false; };
  }, []);

  return (
    <PluginGroup title="Email (SMTP)" description="Kirim laporan otomatis dan balas tugas lewat email.">
      {status === null ? <div className="h-16 animate-pulse rounded-xl bg-muted/60" /> : null}
      {status === "failed" ? <p className="rounded-xl border border-border p-4 text-xs text-muted-foreground">Gagal memuat status Email SMTP.</p> : null}
      {status && status !== "failed" ? <EmailCard status={status} onOpen={() => setOpen(true)} /> : null}
      {status && status !== "failed" ? (
        <Modal open={open} onClose={() => setOpen(false)} title="Pengaturan Email SMTP"
          description="Kredensial disimpan terenkripsi di server. Untuk Gmail, gunakan App Password."
          closeLabel="Tutup" className="max-h-[calc(100dvh-2rem)] max-w-md overflow-y-auto">
          <EmailForm status={status} onUpdated={setStatus} onDone={() => setOpen(false)} />
        </Modal>
      ) : null}
    </PluginGroup>
  );
}

function EmailCard({ status, onOpen }: { readonly status: EmailStatus; readonly onOpen: () => void }) {
  return (
    <PluginList>
      <PluginRow logo={<span className="flex size-7 items-center justify-center rounded-[7px] bg-gradient-to-b from-sky-400 to-blue-600 text-white"><Mail className="size-4" /></span>}
        name="Email SMTP" detail={status.connected ? `${status.from} (${status.host}:${status.port})` : "Host SMTP atau Gmail App Password"}
        state={status.connected ? "connected" : "off"} stateLabel=""
        trailing={
          <span className="flex shrink-0 items-center gap-3">
            {status.connected ? <StateLabel state="connected" text="Aktif" /> : null}
            <Button type="button" size="sm" variant="outline" onClick={onOpen} className="h-8 text-xs">{status.connected ? "Kelola" : "Hubungkan"}</Button>
          </span>
        } />
    </PluginList>
  );
}

interface FormState { host: string; port: number; secure: boolean; user: string; pass: string; from: string; defaultRecipient: string }

function initForm(status: EmailStatus): FormState {
  return {
    host: status.host || "smtp.gmail.com",
    port: status.port || 465,
    secure: status.connected ? status.secure : true,
    user: status.user,
    pass: "",
    from: status.from,
    defaultRecipient: status.defaultRecipient,
  };
}

function useEmailFormActions(
  status: EmailStatus,
  form: FormState,
  onUpdated: (s: EmailStatus) => void,
  onDone: () => void,
) {
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setMsg(null);
    try { await fn(); } finally { setBusy(false); }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const res = await emailApi.save({ ...form, ...(form.pass ? { pass: form.pass } : {}) });
      if (res.ok) { onUpdated(res.data); setMsg({ ok: true, text: "Konfigurasi Email SMTP tersimpan." }); }
      else setMsg({ ok: false, text: res.message || "Gagal menyimpan." });
    });
  };

  const handleTest = () => void run(async () => {
    const res = await emailApi.test(form.defaultRecipient || undefined);
    setMsg(res.ok ? { ok: true, text: `Email tes terkirim ke ${res.data.to}` } : { ok: false, text: res.message });
  });

  const handleDisconnect = () => void run(async () => {
    const res = await emailApi.disconnect();
    if (res.ok) { onUpdated(res.data); onDone(); }
    else setMsg({ ok: false, text: res.message });
  });

  return { busy, msg, handleSave, handleTest, handleDisconnect, showDisconnect: status.connected && status.source === "saved" };
}

function EmailForm({ status, onUpdated, onDone }: {
  readonly status: EmailStatus; readonly onUpdated: (s: EmailStatus) => void; readonly onDone: () => void;
}) {
  const [form, setForm] = React.useState<FormState>(() => initForm(status));
  const { busy, msg, handleSave, handleTest, handleDisconnect, showDisconnect } = useEmailFormActions(status, form, onUpdated, onDone);
  const patch = (next: Partial<FormState>) => setForm((prev) => ({ ...prev, ...next }));

  return (
    <form onSubmit={handleSave} className="space-y-3 pt-1 text-xs">
      <div className="flex flex-wrap gap-1.5">
        {PRESETS.map((p) => (
          <button key={p.label} type="button" onClick={() => patch({ host: p.host, port: p.port, secure: p.secure })}
            className="rounded-full border border-border bg-muted/40 px-2.5 py-0.5 text-[11px] font-medium hover:bg-accent">
            {p.label}
          </button>
        ))}
      </div>
      <EmailInputs form={form} hasPassword={status.hasPassword} patch={patch} />
      {msg ? <p role="status" className={msg.ok ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"}>{msg.text}</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        {showDisconnect ? (
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={handleDisconnect} className="text-destructive">Putuskan</Button>
        ) : <span />}
        <div className="flex items-center gap-2">
          {status.connected ? (
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={handleTest} className="gap-1">
              <Send className="size-3" /> Kirim Tes
            </Button>
          ) : null}
          <Button type="submit" size="sm" disabled={busy} className="gap-1">
            {busy ? <Loader2 className="size-3 animate-spin" /> : null} Simpan
          </Button>
        </div>
      </div>
    </form>
  );
}

function EmailInputs({ form, hasPassword, patch }: {
  readonly form: FormState; readonly hasPassword: boolean; readonly patch: (p: Partial<FormState>) => void;
}) {
  return (
    <div className="grid gap-2.5">
      <div className="grid grid-cols-3 gap-2">
        <div className="col-span-2">
          <label htmlFor="smtp-host" className="mb-1 block font-semibold">Host SMTP</label>
          <input id="smtp-host" value={form.host} onChange={(e) => patch({ host: e.target.value })} required className={fieldCls} />
        </div>
        <div>
          <label htmlFor="smtp-port" className="mb-1 block font-semibold">Port</label>
          <input id="smtp-port" type="number" value={form.port} onChange={(e) => patch({ port: Number(e.target.value) || 587 })} required className={fieldCls} />
        </div>
      </div>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={form.secure} onChange={(e) => patch({ secure: e.target.checked })} />
        <span>Koneksi SSL/TLS Langsung (port 465; jika tidak dicentang memakai STARTTLS)</span>
      </label>
      <div>
        <label htmlFor="smtp-user" className="mb-1 block font-semibold">Username / Akun Email</label>
        <input id="smtp-user" value={form.user} onChange={(e) => patch({ user: e.target.value })} required className={fieldCls} />
      </div>
      <div>
        <label htmlFor="smtp-pass" className="mb-1 block font-semibold">Password / App Password</label>
        <input id="smtp-pass" type="password" value={form.pass} onChange={(e) => patch({ pass: e.target.value })}
          placeholder={hasPassword ? "Kosongkan bila tidak diganti" : "App Password SMTP"} className={fieldCls} />
      </div>
      <div>
        <label htmlFor="smtp-from" className="mb-1 block font-semibold">Alamat Pengirim (From)</label>
        <input id="smtp-from" value={form.from} onChange={(e) => patch({ from: e.target.value })} placeholder="nama@domain.com" required className={fieldCls} />
      </div>
      <div>
        <label htmlFor="smtp-to" className="mb-1 block font-semibold">Penerima Default Laporan (Opsional)</label>
        <input id="smtp-to" value={form.defaultRecipient} onChange={(e) => patch({ defaultRecipient: e.target.value })} placeholder="tujuan@domain.com" className={fieldCls} />
      </div>
    </div>
  );
}
