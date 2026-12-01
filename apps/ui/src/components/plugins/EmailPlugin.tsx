"use client";

import * as React from "react";
import { Loader2, Mail, Send, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { emailApi, type EmailStatus } from "@/lib/plugins/email-api";
import { initSmtpForm, SmtpFields, type SmtpForm } from "./EmailSmtpFields";
import { dangerGhostClass, FormFooter, FormStatus } from "@/components/ui/form";
import { PluginBadge, PluginCard, PluginSkeleton } from "./plugin-ui";

/** Plugins window: the Email SMTP card and its setup dialog (the group heading comes from PluginsSection). */
export function EmailPlugin() {
  const [status, setStatus] = React.useState<EmailStatus | null | "failed">(null);
  const [open, setOpen] = React.useState(false);

  React.useEffect(() => {
    let live = true;
    void emailApi.status().then((res) => { if (live) setStatus(res.ok ? res.data : "failed"); });
    return () => { live = false; };
  }, []);

  if (status === null) return <PluginSkeleton />;
  if (status === "failed") return <PluginCard icon={<Mail />} name="Email SMTP" detail="Gagal memuat status Email SMTP." />;
  return (
    <>
      <PluginCard icon={<Mail />} name="Email SMTP"
        badge={<PluginBadge tone={status.connected ? "on" : "off"}>{status.connected ? "Aktif" : "Belum terhubung"}</PluginBadge>}
        detail={status.connected ? `${status.from} (${status.host}:${status.port})` : "Kirim laporan dan notifikasi lewat email"}
        action={<Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}><Settings2 className="size-3.5" />{status.connected ? "Kelola" : "Hubungkan"}</Button>} />
      <Modal open={open} onClose={() => setOpen(false)} title="Pengaturan Email SMTP" description="Kredensial disimpan terenkripsi di server."
        closeLabel="Tutup" className="max-h-[calc(100dvh-2rem)] max-w-md overflow-y-auto">
        <EmailForm status={status} onUpdated={setStatus} onDone={() => setOpen(false)} />
      </Modal>
    </>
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
    <form onSubmit={handleSave} className="space-y-5 pt-2">
      <SmtpFields form={form} hasPassword={status.hasPassword} patch={patch} />
      {msg ? <FormStatus tone={msg.ok ? "ok" : "error"}>{msg.text}</FormStatus> : null}
      <FormFooter start={showDisconnect ? (
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={handleDisconnect} className={dangerGhostClass}>Putuskan</Button>
      ) : undefined}>
        {status.connected ? (
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={handleTest}><Send className="size-3.5" /> Kirim Tes</Button>
        ) : null}
        <Button type="submit" size="sm" disabled={busy} className="min-w-20">{busy ? <Loader2 className="size-3.5 animate-spin" /> : null} Simpan</Button>
      </FormFooter>
    </form>
  );
}
