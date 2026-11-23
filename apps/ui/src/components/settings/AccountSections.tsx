"use client";

import * as React from "react";
import { Info, KeyRound, UserRound } from "lucide-react";
import { Field } from "@/components/auth/AuthShell";
import { Avatar } from "@/components/chat/ProfileMenu";
import { Button } from "@/components/ui/button";
import { accountApi, type AccountView } from "@/lib/auth/account-api";
import { useI18n } from "@/lib/i18n";
import { BusyLabel, InfoRow, Pill, SettingsCard, StatusText, failureText, formatDate, useStatus } from "./settings-ui";

/** Profile: editable username, email and role (read-only). */
export function ProfileSection({ view, onRenamed }: { readonly view: AccountView; readonly onRenamed: (name: string) => void }) {
  const { t } = useI18n();
  const l = t.account;
  const [name, setName] = React.useState(view.account.displayName);
  const [status, setStatus] = useStatus();
  const dirty = name.trim() !== view.account.displayName && name.trim().length > 0;
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setStatus({ kind: "busy" });
    const result = await accountApi.rename(name.trim());
    if (!result.ok) return setStatus({ kind: "error", text: failureText(result, l) });
    onRenamed(result.data.account.displayName);
    setStatus({ kind: "ok", text: l.saved });
  };
  return (
    <form onSubmit={save} className="grid gap-5">
      <IdentityBanner name={name.trim() || view.account.displayName} email={view.account.email} role={l.roleOwner} />
      <SettingsCard id="profile" icon={<UserRound />} title={l.profileTitle} description={l.profileDesc}
        footer={<><StatusText status={status} />
          <Button type="submit" size="sm" disabled={!dirty || status.kind === "busy"}><BusyLabel busy={status.kind === "busy"} idle={l.save} working={l.saving} /></Button></>}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={l.displayName} value={name} maxLength={80} onChange={(event) => setName(event.target.value)} autoComplete="nickname" />
          <Field label={l.email} value={view.account.email ?? ""} readOnly disabled hint={l.emailHint} />
        </div>
      </SettingsCard>
    </form>
  );
}

function IdentityBanner({ name, email, role }: { readonly name: string; readonly email: string | null; readonly role: string }) {
  return (
    <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[var(--brand-viper)] via-[var(--brand-viper)]/85 to-[var(--brand-viper)]/60 p-5 text-white shadow-lg shadow-[var(--brand-viper)]/20 sm:p-6">
      <div aria-hidden className="absolute -right-12 -top-16 size-48 rounded-full bg-white/10 blur-2xl" />
      <div aria-hidden className="absolute -bottom-20 left-1/3 size-44 rounded-full bg-black/10 blur-2xl" />
      <div className="relative flex items-center gap-4">
        <Avatar name={name} className="size-16 bg-white/20 text-xl ring-4 ring-white/25 backdrop-blur" />
        <div className="min-w-0">
          <div className="truncate text-xl font-bold tracking-tight">{name}</div>
          <div className="truncate text-sm text-white/80">{email}</div>
          <span className="mt-2 inline-flex rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-medium ring-1 ring-white/25">{role}</span>
        </div>
      </div>
    </div>
  );
}

/** Password change; the server signs out every other browser session. */
export function SecuritySection() {
  const { t } = useI18n();
  const l = t.account;
  const reveal = { show: t.auth.showPassword, hide: t.auth.hidePassword };
  const [form, setForm] = React.useState({ current: "", next: "", confirm: "" });
  const [status, setStatus] = useStatus();
  const change = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: event.target.value });
  const mismatch = form.confirm.length > 0 && form.next !== form.confirm;
  const ready = form.current.length > 0 && form.next.length >= 8 && form.next === form.confirm;
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    setStatus({ kind: "busy" });
    const result = await accountApi.changePassword(form.current, form.next);
    if (!result.ok) return setStatus({ kind: "error", text: failureText(result, l) });
    setForm({ current: "", next: "", confirm: "" });
    setStatus({ kind: "ok", text: l.passwordChanged });
  };
  return (
    <form onSubmit={submit}>
      <SettingsCard id="security" icon={<KeyRound />} title={l.securityTitle} description={l.securityDesc}
        footer={<><StatusText status={mismatch ? { kind: "error", text: l.passwordMismatch } : status} />
          <Button type="submit" size="sm" disabled={!ready || status.kind === "busy"}><BusyLabel busy={status.kind === "busy"} idle={l.changePassword} working={l.saving} /></Button></>}>
        <div className="grid gap-4">
          <Field label={l.currentPassword} type="password" autoComplete="current-password" value={form.current} onChange={change("current")} reveal={reveal} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={l.newPassword} type="password" autoComplete="new-password" value={form.next} onChange={change("next")} reveal={reveal} hint={l.passwordHint} minLength={8} />
            <Field label={l.confirmPassword} type="password" autoComplete="new-password" value={form.confirm} onChange={change("confirm")} reveal={reveal} />
          </div>
        </div>
      </SettingsCard>
    </form>
  );
}

/** Installation facts and when the risk acknowledgement was accepted. */
export function AboutSection({ view }: { readonly view: AccountView }) {
  const { t, locale } = useI18n();
  const l = t.account;
  return (
    <SettingsCard id="about" icon={<Info />} title={l.aboutTitle} description={l.aboutDesc}>
      <InfoRow label={l.database}><span className="capitalize">{view.about.database}</span></InfoRow>
      <InfoRow label={l.python}>
        <Pill tone={view.about.python ? "good" : "muted"}>{view.about.python ? l.available : l.unavailable}</Pill>
      </InfoRow>
      <InfoRow label={`${l.terms} · ${l.riskVersion(view.terms.version)}`}>
        {view.terms.accepted
          ? <Pill tone="good">{l.termsAccepted(formatDate(view.terms.acceptedAt, locale))}</Pill>
          : <Pill tone="warn">{l.termsPending}</Pill>}
      </InfoRow>
    </SettingsCard>
  );
}
