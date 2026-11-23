"use client";

import * as React from "react";
import { Info, KeyRound, UserRound } from "lucide-react";
import { Field } from "@/components/auth/AuthShell";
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
    <form onSubmit={save}>
      <SettingsCard id="profile" icon={<UserRound />} title={l.profileTitle} description={l.profileDesc}
        footer={<><StatusText status={status} />
          <Button type="submit" size="sm" disabled={!dirty || status.kind === "busy"}><BusyLabel busy={status.kind === "busy"} idle={l.save} working={l.saving} /></Button></>}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={l.displayName} value={name} maxLength={80} onChange={(event) => setName(event.target.value)} autoComplete="nickname" />
          <Field label={l.email} value={view.account.email ?? ""} readOnly disabled hint={l.emailHint} />
        </div>
        <div className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
          {l.role}: <Pill tone="good">{l.roleOwner}</Pill>
        </div>
      </SettingsCard>
    </form>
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
