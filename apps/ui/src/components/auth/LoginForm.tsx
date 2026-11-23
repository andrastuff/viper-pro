"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { fetchSetupStatus, safeNext, signIn, storeSession, type AuthResult } from "@/lib/auth/pro-auth";
import { AuthShell, Field, FormError } from "./AuthShell";

const go = (path: string) => window.location.assign(new URL(path, window.location.origin).toString());

/** /login: Viper Pro's own sign-in. Sends a fresh install to /setup first; afterwards goes to ?next= (default /chat). */
export function LoginForm() {
  const { t } = useI18n();
  const [username, setUsername] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  React.useEffect(() => {
    const reason = new URLSearchParams(window.location.search).get("reason");
    void fetchSetupStatus().then((status) => {
      if (status?.needsSetup) return go("/setup");
      setNotice(status === null ? t.auth.serverDown : reason === "expired" ? t.auth.sessionEnded : reason === "setup-done" ? t.auth.setupDone : null);
    });
  }, [t]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true); setError(null);
    const result = await signIn(username.trim().toLowerCase(), password);
    if (result.ok) {
      storeSession(result.token, result.expiresAt);
      go(safeNext(new URLSearchParams(window.location.search).get("next")));
      return;
    }
    setBusy(false); setError(loginError(result, t.auth));
  };

  return (
    <AuthShell title={t.auth.loginTitle}>
      <form onSubmit={submit} className="space-y-4">
        {notice ? <p className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">{notice}</p> : null}
        <Field label={t.auth.username} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoFocus required />
        <Field label={t.auth.password} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        <FormError message={error} />
        <Button type="submit" className="w-full" disabled={busy || !username || !password}>{busy ? t.auth.working : t.auth.loginSubmit}</Button>
      </form>
    </AuthShell>
  );
}

function loginError(result: Extract<AuthResult, { ok: false }>, labels: ReturnType<typeof useI18n>["t"]["auth"]): string {
  if (result.code === "INVALID_LOGIN" || result.code === "INVALID_INPUT") return labels.loginFailed;
  if (result.code === "TOO_MANY_ATTEMPTS") return labels.tooMany(result.retryAfterSeconds ?? 900);
  if (result.code === "UNREACHABLE") return labels.serverDown;
  if (result.code === "SETUP_REQUIRED") { go("/setup"); return ""; }
  return result.message || labels.genericError;
}
