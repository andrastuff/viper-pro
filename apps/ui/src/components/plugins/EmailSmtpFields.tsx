"use client";

import * as React from "react";
import { Eye, EyeOff } from "lucide-react";
import type { EmailStatus } from "@/lib/plugins/email-api";
import { cn } from "@/lib/utils";

/** SMTP setup fields (Settings → Plugins → Email): server, account and delivery, separated by thin dividers. */
export interface SmtpForm { host: string; port: number; secure: boolean; user: string; pass: string; from: string; defaultRecipient: string }

export function initSmtpForm(status: EmailStatus): SmtpForm {
  // Not connected yet: consistent Gmail defaults (SSL on 465); SSL on the server's default 587 would fail to connect.
  const server = status.connected ? { host: status.host, port: status.port, secure: status.secure } : { host: status.host || "smtp.gmail.com", port: 465, secure: true };
  return { ...server, user: status.user, pass: "", from: status.from, defaultRecipient: status.defaultRecipient };
}

const fieldCls = "h-9 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground shadow-2xs transition-colors "
  + "placeholder:text-muted-foreground/70 focus:border-[var(--brand-viper)]/60 focus:outline-none focus:ring-3 focus:ring-[var(--brand-viper)]/15";

function Field({ id, label, hint, children }: { readonly id: string; readonly label: string; readonly hint?: string; readonly children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-medium text-foreground">{label}</label>
      {children}
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function ServerFields({ form, patch }: { readonly form: SmtpForm; readonly patch: (p: Partial<SmtpForm>) => void }) {
  // The usual port follows SSL/TLS while the port is still a standard one (465 / 587).
  const setSecure = (secure: boolean) => patch({ secure, ...(form.port === 465 || form.port === 587 ? { port: secure ? 465 : 587 } : {}) });
  return (
    <>
      <div className="grid grid-cols-[1fr_6.5rem] gap-3">
        <Field id="smtp-host" label="Host SMTP">
          <input id="smtp-host" value={form.host} onChange={(e) => patch({ host: e.target.value })} required placeholder="smtp.gmail.com" className={fieldCls} />
        </Field>
        <Field id="smtp-port" label="Port">
          <input id="smtp-port" type="number" inputMode="numeric" value={form.port} onChange={(e) => patch({ port: Number(e.target.value) || 587 })} required className={fieldCls} />
        </Field>
      </div>
      <label className="flex cursor-pointer items-center gap-2.5 text-[13px]">
        <input type="checkbox" checked={form.secure} onChange={(e) => setSecure(e.target.checked)} className="size-4 accent-[var(--brand-viper)]" />
        <span>SSL/TLS langsung <span className="text-muted-foreground">(port 465; tanpa centang memakai STARTTLS)</span></span>
      </label>
    </>
  );
}

function PasswordInput({ value, hasPassword, onChange }: { readonly value: string; readonly hasPassword: boolean; readonly onChange: (v: string) => void }) {
  const [shown, setShown] = React.useState(false);
  return (
    <div className="relative">
      <input id="smtp-pass" type={shown ? "text" : "password"} value={value} onChange={(e) => onChange(e.target.value)} autoComplete="new-password"
        placeholder={hasPassword ? "•••••••• (tersimpan)" : "App Password SMTP"} className={cn(fieldCls, "pr-10")} />
      <button type="button" onClick={() => setShown(!shown)} aria-label={shown ? "Sembunyikan password" : "Tampilkan password"}
        className="absolute inset-y-0 right-1 my-auto flex size-7 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring outline-none">
        {shown ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}

export function SmtpFields({ form, hasPassword, patch }: {
  readonly form: SmtpForm; readonly hasPassword: boolean; readonly patch: (p: Partial<SmtpForm>) => void;
}) {
  return (
    <div className="space-y-5">
      <div className="space-y-4"><ServerFields form={form} patch={patch} /></div>
      <div className="space-y-4 border-t border-border/60 pt-5">
        <Field id="smtp-user" label="Username / Akun Email">
          <input id="smtp-user" value={form.user} onChange={(e) => patch({ user: e.target.value })} required autoComplete="username" placeholder="nama@domain.com" className={fieldCls} />
        </Field>
        <Field id="smtp-pass" label="Password / App Password" hint={hasPassword ? "Kosongkan bila tidak diganti." : "Untuk Gmail, buat App Password di pengaturan akun Google."}>
          <PasswordInput value={form.pass} hasPassword={hasPassword} onChange={(pass) => patch({ pass })} />
        </Field>
      </div>
      <div className="space-y-4 border-t border-border/60 pt-5">
        <Field id="smtp-from" label="Alamat Pengirim (From)">
          <input id="smtp-from" type="text" inputMode="email" value={form.from} onChange={(e) => patch({ from: e.target.value })} placeholder="nama@domain.com" required className={fieldCls} />
        </Field>
        <Field id="smtp-to" label="Penerima Default Laporan (Opsional)" hint="Dipakai untuk laporan otomatis dan email tes.">
          <input id="smtp-to" type="text" inputMode="email" value={form.defaultRecipient} onChange={(e) => patch({ defaultRecipient: e.target.value })} placeholder="tujuan@domain.com" className={fieldCls} />
        </Field>
      </div>
    </div>
  );
}
