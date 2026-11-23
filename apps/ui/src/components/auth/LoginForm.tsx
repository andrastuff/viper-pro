"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import type { AuthLabels } from "@/lib/auth/labels";
import { fetchSetupStatus, safeNext, signIn, storeSession, type Failure, type SetupStatus } from "@/lib/auth/pro-auth";
import { AuthShell, Field, FormError } from "./AuthShell";

const go = (path: string) => window.location.assign(new URL(path, window.location.origin).toString());

function noticeFor(status: SetupStatus | null, reason: string | null, t: AuthLabels): string | null {
  if (status === null) return t.serverDown;
  if (status.phase === "continue" || reason === "continue") return t.continueSetup;
  if (reason === "expired") return t.sessionEnded;
  return reason === "setup-done" ? t.setupDone : null;
}

export function loginError(result: Failure, t: AuthLabels): string {
  if (result.code === "INVALID_LOGIN" || result.code === "INVALID_INPUT") return t.loginFailed;
  if (result.code === "TOO_MANY_ATTEMPTS") return t.tooMany(result.retryAfterSeconds ?? 900);
  return result.code === "UNREACHABLE" ? t.serverDown : result.message || t.genericError;
}

/**
 * /login: email + password. A fresh install goes to /setup; an owner whose onboarding is unfinished continues it
 * there after signing in; everyone else goes to ?next= (default /chat).
 */
export function LoginForm() {
  const { t } = useI18n();
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  React.useEffect(() => {
    const reason = new URLSearchParams(window.location.search).get("reason");
    void fetchSetupStatus().then((status) => {
      if (status?.phase === "account") return go("/setup");
      setNotice(noticeFor(status, reason, t.auth));
    });
  }, [t]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true); setError(null);
    const result = await signIn(email.trim().toLowerCase(), password);
    if (!result.ok) { setBusy(false); if (result.code === "SETUP_REQUIRED") return go("/setup"); return setError(loginError(result, t.auth)); }
    storeSession(result.token, result.expiresAt);
    go(result.account?.onboarded === false ? "/setup" : safeNext(new URLSearchParams(window.location.search).get("next")));
  };

  return (
    <AuthShell title={t.auth.loginTitle}>
      <form onSubmit={submit} className="space-y-4">
        {notice ? <p className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">{notice}</p> : null}
        <Field label={t.auth.email} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" autoFocus required />
        <Field label={t.auth.password} type="password" reveal={{ show: t.auth.showPassword, hide: t.auth.hidePassword }} value={password}
          onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        <FormError message={error} />
        <Button type="submit" className="w-full" disabled={busy || !email || !password}>{busy ? t.auth.working : t.auth.loginSubmit}</Button>
      </form>
    </AuthShell>
  );
}
