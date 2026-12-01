"use client";

import * as React from "react";
import type { EmailStatus } from "@/lib/plugins/email-api";
import { Field, FormGroup, FormGroups, SecretInput, TextInput } from "@/components/ui/form";

/** SMTP setup fields (Settings → Plugins → Email): server, account and delivery, in the shared form kit. */
export interface SmtpForm { host: string; port: number; secure: boolean; user: string; pass: string; from: string; defaultRecipient: string }

export function initSmtpForm(status: EmailStatus): SmtpForm {
  // Not connected yet: consistent Gmail defaults (SSL on 465); SSL on the server's default 587 would fail to connect.
  const server = status.connected ? { host: status.host, port: status.port, secure: status.secure } : { host: status.host || "smtp.gmail.com", port: 465, secure: true };
  return { ...server, user: status.user, pass: "", from: status.from, defaultRecipient: status.defaultRecipient };
}

function ServerFields({ form, patch }: { readonly form: SmtpForm; readonly patch: (p: Partial<SmtpForm>) => void }) {
  // The usual port follows SSL/TLS while the port is still a standard one (465 / 587).
  const setSecure = (secure: boolean) => patch({ secure, ...(form.port === 465 || form.port === 587 ? { port: secure ? 465 : 587 } : {}) });
  return (
    <FormGroup>
      <div className="grid grid-cols-[1fr_6.5rem] gap-3">
        <Field id="smtp-host" label="Host SMTP">
          <TextInput id="smtp-host" value={form.host} onChange={(e) => patch({ host: e.target.value })} required placeholder="smtp.gmail.com" />
        </Field>
        <Field id="smtp-port" label="Port">
          <TextInput id="smtp-port" type="number" inputMode="numeric" value={form.port} onChange={(e) => patch({ port: Number(e.target.value) || 587 })} required />
        </Field>
      </div>
      <label className="flex cursor-pointer items-center gap-2.5 text-[13px]">
        <input type="checkbox" checked={form.secure} onChange={(e) => setSecure(e.target.checked)} className="size-4 accent-[var(--brand-viper)]" />
        <span>SSL/TLS langsung <span className="text-muted-foreground">(port 465; tanpa centang memakai STARTTLS)</span></span>
      </label>
    </FormGroup>
  );
}

export function SmtpFields({ form, hasPassword, patch }: {
  readonly form: SmtpForm; readonly hasPassword: boolean; readonly patch: (p: Partial<SmtpForm>) => void;
}) {
  return (
    <FormGroups>
      <ServerFields form={form} patch={patch} />
      <FormGroup>
        <Field id="smtp-user" label="Username / Akun Email">
          <TextInput id="smtp-user" value={form.user} onChange={(e) => patch({ user: e.target.value })} required autoComplete="username" placeholder="nama@domain.com" />
        </Field>
        <Field id="smtp-pass" label="Password / App Password" hint={hasPassword ? "Kosongkan bila tidak diganti." : "Untuk Gmail, buat App Password di pengaturan akun Google."}>
          <SecretInput id="smtp-pass" value={form.pass} onChange={(pass) => patch({ pass })} placeholder={hasPassword ? "•••••••• (tersimpan)" : "App Password SMTP"} />
        </Field>
      </FormGroup>
      <FormGroup>
        <Field id="smtp-from" label="Alamat Pengirim (From)">
          <TextInput id="smtp-from" inputMode="email" value={form.from} onChange={(e) => patch({ from: e.target.value })} placeholder="nama@domain.com" required />
        </Field>
        <Field id="smtp-to" label="Penerima Default Laporan (Opsional)" hint="Dipakai untuk laporan otomatis dan email tes.">
          <TextInput id="smtp-to" inputMode="email" value={form.defaultRecipient} onChange={(e) => patch({ defaultRecipient: e.target.value })} placeholder="tujuan@domain.com" />
        </Field>
      </FormGroup>
    </FormGroups>
  );
}
