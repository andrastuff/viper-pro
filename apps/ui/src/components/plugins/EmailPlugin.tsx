"use client";

import * as React from "react";
import { CircleAlert, CircleCheck, Loader2, Mail, Send, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { emailApi, type EmailStatus } from "@/lib/plugins/email-api";
import { cn } from "@/lib/utils";
import { initSmtpForm, SmtpFields, type SmtpForm } from "./EmailSmtpFields";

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
    <div className="mt-6">
      <div className="mb-3">
        <div className="text-sm font-semibold">Notifikasi &amp; Kirim Email (SMTP)</div>
        <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
          Hubungkan akun email SMTP agar Viper bisa mengirim laporan otomatis atau membalas tugas lewat email.
        </p>
      </div>
      {status === null ? <div className="h-16 animate-pulse rounded-2xl bg-muted/50" /> : null}
      {status === "failed" ? <p className="rounded-2xl border border-border p-4 text-xs text-muted-foreground">Gagal memuat status Email SMTP.</p> : null}
      {status && status !== "failed" ? <EmailCard status={status} onOpen={() => setOpen(true)} /> : null}
      {status && status !== "failed" ? (
        <Modal open={open} onClose={() => setOpen(false)} title="Pengaturan Email SMTP"
          description="Kredensial disimpan terenkripsi di server."
          closeLabel="Tutup" className="max-h-[calc(100dvh-2rem)] max-w-md overflow-y-auto">
          <EmailForm status={status} onUpdated={setStatus} onDone={() => setOpen(false)} />
        </Modal>
      ) : null}
    </div>
  );
}

function EmailCard({ status, onOpen }: { readonly status: EmailStatus; readonly onOpen: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl border border-border/70 p-3">
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted/60 text-foreground">
          <Mail className="size-5" />
        </span>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold">Email SMTP</span>
            <span className={cn("rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase",
              status.connected
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "border-border bg-muted text-muted-foreground")}>
              {status.connected ? "Aktif" : "Belum Terhubung"}
            </span>
          </div>
          <p className="truncate text-xs text-muted-foreground">
            {status.connected ? `${status.from} (${status.host}:${status.port})` : "Atur host SMTP atau Gmail App Password"}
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

function useEmailFormActions(
  status: EmailStatus,
  form: SmtpForm,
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
  const [form, setForm] = React.useState<SmtpForm>(() => initSmtpForm(status));
  const { busy, msg, handleSave, handleTest, handleDisconnect, showDisconnect } = useEmailFormActions(status, form, onUpdated, onDone);
  const patch = (next: Partial<SmtpForm>) => setForm((prev) => ({ ...prev, ...next }));

  return (
    <form onSubmit={handleSave} className="pt-2">
      <SmtpFields form={form} hasPassword={status.hasPassword} patch={patch} />
      {msg ? (
        <p role="status" className={cn("mt-5 flex items-start gap-2 rounded-lg border px-3 py-2 text-[13px]",
          msg.ok ? "border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300" : "border-destructive/30 bg-destructive/5 text-destructive")}>
          {msg.ok ? <CircleCheck className="mt-0.5 size-4 shrink-0" /> : <CircleAlert className="mt-0.5 size-4 shrink-0" />}
          <span className="min-w-0 break-words">{msg.text}</span>
        </p>
      ) : null}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-4">
        {showDisconnect ? (
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={handleDisconnect}
            className="text-destructive hover:bg-destructive/10 hover:text-destructive">Putuskan</Button>
        ) : <span />}
        <div className="flex items-center gap-2">
          {status.connected ? (
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={handleTest}>
              <Send className="size-3.5" /> Kirim Tes
            </Button>
          ) : null}
          <Button type="submit" size="sm" disabled={busy} className="min-w-20">
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : null} Simpan
          </Button>
        </div>
      </div>
    </form>
  );
}
