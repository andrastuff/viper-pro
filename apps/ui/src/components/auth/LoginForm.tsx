"use client";

import * as React from "react";
import { ArrowRight, Info, Loader2 } from "lucide-react";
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

function LoginNotice({ notice }: { readonly notice: string | null }) {
  if (!notice) return null;
  return (
    <div className="flex items-start gap-2.5 rounded-xl border border-blue-500/20 bg-blue-500/10 p-3 text-xs text-blue-900 dark:border-blue-400/20 dark:bg-blue-950/30 dark:text-blue-200">
      <Info className="size-4 shrink-0 mt-0.5 text-blue-600 dark:text-blue-400" aria-hidden />
      <span>{notice}</span>
    </div>
  );
}

function LoginButton({
  busy,
  disabled,
  label,
  workingLabel,
}: {
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly label: string;
  readonly workingLabel: string;
}) {
  return (
    <Button
      type="submit"
      className="group h-11 w-full rounded-xl bg-[var(--brand-viper)] text-sm font-medium text-white shadow-md shadow-[var(--brand-viper)]/20 transition-all hover:bg-[var(--brand-viper)]/90 hover:shadow-lg hover:shadow-[var(--brand-viper)]/25 active:scale-[0.99] disabled:opacity-60 cursor-pointer"
      disabled={disabled}
    >
      {busy ? (
        <span className="inline-flex items-center gap-2">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          {workingLabel}
        </span>
      ) : (
        <span className="inline-flex items-center gap-1.5">
          {label}
          <ArrowRight className="size-4 opacity-70 transition-transform group-hover:translate-x-0.5" aria-hidden />
        </span>
      )}
    </Button>
  );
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
    if (!result.ok) {
      setBusy(false);
      if (result.code === "SETUP_REQUIRED") return go("/setup");
      return setError(loginError(result, t.auth));
    }
    storeSession(result.token, result.expiresAt);
    const next = safeNext(new URLSearchParams(window.location.search).get("next"));
    go(result.account?.onboarded === false ? "/setup" : next);
  };

  return (
    <AuthShell title={t.auth.loginTitle} subtitle="Masuk ke workspace lokal atau tim Anda" logoHref="/">
      <form onSubmit={submit} className="space-y-4">
        <LoginNotice notice={notice} />
        <Field
          label={t.auth.email}
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          placeholder="nama@domain.com"
          autoFocus
          required
        />
        <Field
          label={t.auth.password}
          type="password"
          reveal={{ show: t.auth.showPassword, hide: t.auth.hidePassword }}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          placeholder="••••••••"
          required
        />
        <FormError message={error} />
        <LoginButton busy={busy} disabled={busy || !email || !password} label={t.auth.loginSubmit} workingLabel={t.auth.working} />
      </form>
    </AuthShell>
  );
}
