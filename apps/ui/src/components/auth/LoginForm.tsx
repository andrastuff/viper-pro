"use client";

import * as React from "react";
import { ArrowRight, Info, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import type { AuthLabels } from "@/lib/auth/labels";
import { fetchSetupStatus, safeNext, signIn, startWorkspaceSso, storeSession, verifySession, type Failure, type SetupStatus, type WorkspaceProvider } from "@/lib/auth/pro-auth";
import { clearNavLedger, safeNavigate } from "@/lib/nav/safe-navigate";
import { AuthShell, Field, FormError } from "./AuthShell";
import { WorkspaceLoginOptions } from "./WorkspaceLoginOptions";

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
        <span className="inline-flex items-center gap-2">
          {label}
          <ArrowRight className="size-4 opacity-70 transition-transform group-hover:translate-x-0.5" aria-hidden />
        </span>
      )}
    </Button>
  );
}

function takeSsoError(): string | null {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  const ssoError = params.get("sso_error");
  if (!ssoError) return null;
  params.delete("sso_error");
  const qs = params.toString();
  window.history.replaceState(null, "", window.location.pathname + (qs ? `?${qs}` : ""));
  return ssoError;
}

function useLoginNotice(t: AuthLabels): string | null {
  const [notice, setNotice] = React.useState<string | null>(null);
  React.useEffect(() => {
    const reason = new URLSearchParams(window.location.search).get("reason");
    void fetchSetupStatus().then((status) => {
      if (status?.phase === "account") return setNotice(navigateOrExplain("/setup", t));
      setNotice(noticeFor(status, reason, t));
    });
  }, [t]);
  return notice;
}

/**
 * Where to go after a successful sign-in.
 *
 * The server answered 200, so the session cookie should be set — but a cookie that was not stored (an unusable expiry,
 * a blocked cookie, a proxy that strips Set-Cookie) makes the guard send the visitor straight back here, and repeating
 * that is the "page reloads forever" symptom. Ask once whether the session is real, and refuse to bounce when the
 * destination was already visited moments ago.
 */
async function afterSignIn(destination: string, t: AuthLabels): Promise<string | null> {
  const session = await verifySession();
  if (session === "rejected") return t.sessionEnded;
  return navigateOrExplain(destination, t);
}

/**
 * Leave /login, but never in a loop. /login -> /setup -> /login is the same failure as /chat -> /login, only with the
 * setup pages; the guard also redirects to /setup from here, so this hop needs the same protection.
 */
function navigateOrExplain(destination: string, t: AuthLabels): string | null {
  const outcome = safeNavigate(destination);
  if (outcome.kind === "blocked") return t.loopBlocked;
  return outcome.kind === "invalid" ? t.genericError : null;
}

/**
 * Sign in, then move on. Returns the message to show, or null when the browser was sent to the next page.
 *
 * Kept out of the component so the whole path (credentials -> cookie -> session check -> navigation) reads in one
 * place; the query string is read here because it cannot change without a page load.
 */
async function attemptSignIn(email: string, password: string, t: AuthLabels): Promise<string | null> {
  const result = await signIn(email.trim().toLowerCase(), password);
  if (!result.ok) return result.code === "SETUP_REQUIRED" ? navigateOrExplain("/setup", t) : loginError(result, t);
  storeSession(result.token, result.expiresAt);
  clearNavLedger();
  // An owner whose onboarding is unfinished continues it in the wizard; everyone else goes to ?next= (default /chat).
  const destination = result.account?.onboarded === false ? "/setup" : safeNext(new URLSearchParams(window.location.search).get("next"));
  return afterSignIn(destination, t);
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
  const [ssoBusy, setSsoBusy] = React.useState<WorkspaceProvider | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const notice = useLoginNotice(t.auth);

  React.useEffect(() => {
    const ssoError = takeSsoError();
    if (ssoError) setError(ssoError);
  }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true); setError(null);
    setError(await attemptSignIn(email, password, t.auth));
    setBusy(false);
  };

  const startSso = async (provider: WorkspaceProvider) => {
    setSsoBusy(provider); setError(null);
    const result = await startWorkspaceSso(provider, new URLSearchParams(window.location.search).get("next"));
    if (!result.ok) { setSsoBusy(null); return setError(loginError(result, t.auth)); }
    window.location.assign(result.authUrl);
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
          value={password}
          reveal={{ show: t.auth.showPassword, hide: t.auth.hidePassword }}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          placeholder="••••••••"
          required
        />
        <FormError message={error} />
        <LoginButton busy={busy} disabled={busy || ssoBusy !== null || !email || !password} label={t.auth.loginSubmit} workingLabel={t.auth.working} />
        <WorkspaceLoginOptions t={t.auth} busyProvider={ssoBusy} disabled={busy || ssoBusy !== null} onSelect={(p) => void startSso(p)} />
      </form>
    </AuthShell>
  );
}
