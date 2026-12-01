"use client";

import * as React from "react";
import { Eye, EyeOff } from "lucide-react";
import type { EmailStatus } from "@/lib/plugins/email-api";
import { cn } from "@/lib/utils";

/** SMTP setup fields (Settings → Plugins → Email): provider presets, server, account and delivery, in labelled sections. */
export interface SmtpForm { host: string; port: number; secure: boolean; user: string; pass: string; from: string; defaultRecipient: string }

const PRESETS = [
  { label: "Gmail (App Password)", short: "Gmail", host: "smtp.gmail.com", port: 465, secure: true },
  { label: "Outlook / 365", short: "Outlook / 365", host: "smtp.office365.com", port: 587, secure: false },
  { label: "Custom SMTP", short: "Custom", host: "", port: 587, secure: false },
] as const;

export function initSmtpForm(status: EmailStatus): SmtpForm {
  return { host: status.host || "smtp.gmail.com", port: status.port || 465, secure: status.connected ? status.secure : true,
    user: status.user, pass: "", from: status.from, defaultRecipient: status.defaultRecipient };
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

function Section({ title, children }: { readonly title: string; readonly children: React.ReactNode }) {
  return (
    <fieldset className="space-y-3">
      <legend className="mb-3 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{title}</legend>
      {children}
    </fieldset>
  );
}

/** Two or three equal options in one pill (presets, security). The active one is raised. */
function Segmented({ label, options, active, onPick }: {
  readonly label: string; readonly options: readonly { key: string; text: string; name: string }[]; readonly active: string | null; readonly onPick: (key: string) => void;
}) {
  return (
    <div role="group" aria-label={label} className="grid auto-cols-fr grid-flow-col gap-1 rounded-xl bg-muted/60 p-1">
      {options.map((option) => (
        <button key={option.key} type="button" aria-label={option.name} aria-pressed={active === option.key} onClick={() => onPick(option.key)}
          className={cn("h-8 truncate rounded-lg px-2 text-[13px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
            active === option.key ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground")}>
          {option.text}
        </button>
      ))}
    </div>
  );
}

function ServerSection({ form, patch }: { readonly form: SmtpForm; readonly patch: (p: Partial<SmtpForm>) => void }) {
  const preset = PRESETS.find((p) => p.host === form.host && p.host !== "")?.label ?? (form.host ? "Custom SMTP" : null);
  const pickPreset = (key: string) => { const p = PRESETS.find((item) => item.label === key); if (p) patch({ host: p.host, port: p.port, secure: p.secure }); };
  // The usual port follows the security mode when the port is still a standard one.
  const pickSecurity = (key: string) => {
    const secure = key === "ssl";
    patch({ secure, ...(form.port === 465 || form.port === 587 ? { port: secure ? 465 : 587 } : {}) });
  };
  return (
    <Section title="Server">
      <Segmented label="Penyedia" active={preset} onPick={pickPreset}
        options={PRESETS.map((p) => ({ key: p.label, text: p.short, name: p.label }))} />
      <div className="grid grid-cols-[1fr_6.5rem] gap-3">
        <Field id="smtp-host" label="Host SMTP">
          <input id="smtp-host" value={form.host} onChange={(e) => patch({ host: e.target.value })} required placeholder="smtp.domain.com" className={fieldCls} />
        </Field>
        <Field id="smtp-port" label="Port">
          <input id="smtp-port" type="number" inputMode="numeric" value={form.port} onChange={(e) => patch({ port: Number(e.target.value) || 587 })} required className={fieldCls} />
        </Field>
      </div>
      <div>
        <div className="mb-1.5 text-[13px] font-medium">Keamanan</div>
        <Segmented label="Keamanan koneksi" active={form.secure ? "ssl" : "starttls"} onPick={pickSecurity}
          options={[{ key: "ssl", text: "SSL/TLS", name: "SSL/TLS langsung" }, { key: "starttls", text: "STARTTLS", name: "STARTTLS" }]} />
        <p className="mt-1 text-xs text-muted-foreground">SSL/TLS umumnya port 465, STARTTLS port 587.</p>
      </div>
    </Section>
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
    <div className="space-y-6">
      <ServerSection form={form} patch={patch} />
      <Section title="Akun">
        <Field id="smtp-user" label="Username / Akun Email">
          <input id="smtp-user" value={form.user} onChange={(e) => patch({ user: e.target.value })} required autoComplete="username" placeholder="nama@domain.com" className={fieldCls} />
        </Field>
        <Field id="smtp-pass" label="Password / App Password" hint={hasPassword ? "Kosongkan bila tidak diganti." : "Untuk Gmail, buat App Password di pengaturan akun Google."}>
          <PasswordInput value={form.pass} hasPassword={hasPassword} onChange={(pass) => patch({ pass })} />
        </Field>
      </Section>
      <Section title="Pengiriman">
        <Field id="smtp-from" label="Alamat Pengirim (From)">
          <input id="smtp-from" type="email" value={form.from} onChange={(e) => patch({ from: e.target.value })} placeholder="nama@domain.com" required className={fieldCls} />
        </Field>
        <Field id="smtp-to" label="Penerima Default Laporan (Opsional)" hint="Dipakai untuk laporan otomatis dan email tes.">
          <input id="smtp-to" type="email" value={form.defaultRecipient} onChange={(e) => patch({ defaultRecipient: e.target.value })} placeholder="tujuan@domain.com" className={fieldCls} />
        </Field>
      </Section>
    </div>
  );
}
