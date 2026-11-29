"use client";

import * as React from "react";
import { Loader2, Terminal } from "lucide-react";
import { PluginGroup, PluginList, PluginRow } from "./plugin-ui";
import { GitHubLogo } from "./BrandIcons";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useI18n } from "@/lib/i18n";
import { githubApi, githubLoginPopup, type GitHubStatus } from "@/lib/plugins/github-api";

const fieldCls = "w-full rounded-xl border border-border bg-background px-3 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-[var(--brand-viper)]/30";

/** Settings → Plugins: GitHub connection card (personal access token or the machine's signed-in `gh` CLI). */
export function GitHubPlugin() {
  const { locale } = useI18n();
  const id = locale === "id";
  const [status, setStatus] = React.useState<GitHubStatus | null | "failed">(null);
  const [open, setOpen] = React.useState(false);
  const reload = React.useCallback(async () => {
    const res = await githubApi.status();
    setStatus(res.ok ? res.data : "failed");
  }, []);
  React.useEffect(() => {
    let live = true;
    void githubApi.status().then((res) => { if (live) setStatus(res.ok ? res.data : "failed"); });
    return () => { live = false; };
  }, []);

  return (
    <PluginGroup title="GitHub" description={id ? "Baca repo, PR, dan issue." : "Read repos, PRs, and issues."}>
      <GitHubBody status={status} id={id} open={open} setOpen={setOpen} reload={reload} />
    </PluginGroup>
  );
}

function GitHubBody({ status, id, open, setOpen, reload }: {
  readonly status: GitHubStatus | null | "failed"; readonly id: boolean; readonly open: boolean;
  readonly setOpen: (value: boolean) => void; readonly reload: () => Promise<void>;
}) {
  if (status === null) return <div className="h-16 animate-pulse rounded-xl bg-muted/60" />;
  if (status === "failed") return <p className="rounded-xl border border-border p-4 text-xs text-muted-foreground">{id ? "Gagal memuat status GitHub." : "Failed to load GitHub status."}</p>;
  return (
    <>
      <GitHubCard status={status} id={id} onOpen={() => setOpen(true)} />
      <Modal open={open} onClose={() => setOpen(false)} title={id ? "Hubungkan GitHub" : "Connect GitHub"}
        description={id ? "Masuk dengan akun GitHub Anda." : "Sign in with your GitHub account."}
        closeLabel={id ? "Tutup" : "Close"} className="max-h-[calc(100dvh-2rem)] max-w-md overflow-y-auto">
        <GitHubForm status={status} id={id} onChanged={reload} onDone={() => setOpen(false)} />
      </Modal>
    </>
  );
}

function GitHubCard({ status, id, onOpen }: { readonly status: GitHubStatus; readonly id: boolean; readonly onOpen: () => void }) {
  const via = status.authType === "gh_cli" ? " (gh CLI)" : "";
  const detail = status.connected
    ? `@${status.user?.login ?? "github"}${via}`
    : (id ? "Review code, pull request, commit, dan issue" : "Review code, pull requests, commits, and issues");
  const label = status.connected ? (id ? "Terhubung" : "Connected") : (id ? "Hubungkan" : "Connect");
  return (
    <PluginList>
      <PluginRow logo={<GitHubLogo />} name="GitHub" detail={detail} state={status.connected ? "connected" : "off"}
        stateLabel={label} label={`GitHub: ${detail}`} onClick={onOpen} />
    </PluginList>
  );
}

type Outcome = { readonly ok: boolean; readonly message?: string };

function useGitHubActions(id: boolean, onChanged: () => Promise<void>, onDone: () => void) {
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const run = async (fn: () => Promise<Outcome>, success: string, close = false) => {
    setBusy(true); setMsg(null);
    const res = await fn();
    setBusy(false);
    if (!res.ok) { setMsg({ ok: false, text: res.message || (id ? "Gagal menghubungkan GitHub." : "Could not connect GitHub.") }); return false; }
    setMsg({ ok: true, text: success });
    await onChanged();
    if (close) onDone();
    return true;
  };
  return { busy, msg, run };
}

/** Opens GitHub's own login page in a popup and waits for it to report back. */
async function signInWithGitHub(id: boolean): Promise<Outcome> {
  const started = await githubApi.oauthAuthorize();
  if (!started.ok) return started;
  const popup = githubLoginPopup(started.data.authUrl);
  if (!popup) { window.location.assign(started.data.authUrl); return { ok: true }; }
  const outcome = await popup.result;
  if (outcome.ok || outcome.message) return outcome;
  return { ok: false, message: id ? "Login dibatalkan." : "Sign-in cancelled." };
}

function GitHubForm({ status, id, onChanged, onDone }: {
  readonly status: GitHubStatus; readonly id: boolean; readonly onChanged: () => Promise<void>; readonly onDone: () => void;
}) {
  const { busy, msg, run } = useGitHubActions(id, onChanged, onDone);
  const oauth = Boolean(status.oauthAvailable);
  return (
    <div className="space-y-3 pt-1 text-xs">
      <ConnectedInfo status={status} id={id} />
      {oauth ? (
        <Button type="button" size="sm" disabled={busy} className="w-full gap-2"
          onClick={() => void run(() => signInWithGitHub(id), id ? "GitHub terhubung." : "GitHub connected.", true)}>
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <GitHubLogo className="size-4" />}
          {status.connected ? (id ? "Masuk dengan akun lain" : "Sign in with another account") : (id ? "Masuk dengan GitHub" : "Sign in with GitHub")}
        </Button>
      ) : <OAuthSetupHint id={id} />}
      <OtherWays status={status} id={id} busy={busy} run={run} defaultOpen={!oauth} />
      {msg ? <p role="status" className={msg.ok ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"}>{msg.text}</p> : null}
      {status.connected ? (
        <DisconnectRow id={id} busy={busy} onClick={() => void run(() => githubApi.disconnect(), id ? "GitHub diputus." : "GitHub disconnected.", true)} />
      ) : null}
    </div>
  );
}

/** How to turn on "Sign in with GitHub": the exact callback URL to register and where the two values go. */
function OAuthSetupHint({ id }: { readonly id: boolean }) {
  const callback = `${typeof window === "undefined" ? "" : window.location.origin}/api/integrations/github/callback`;
  return (
    <div className="space-y-1.5 rounded-xl border border-border bg-muted/30 p-3 text-muted-foreground">
      <p className="font-medium text-foreground">{id ? "Aktifkan login GitHub (sekali saja)" : "Turn on GitHub sign-in (once)"}</p>
      <ol className="list-decimal space-y-1 pl-4">
        <li>
          <a href="https://github.com/settings/applications/new" target="_blank" rel="noreferrer noopener" className="font-medium text-[var(--brand-viper)] hover:underline">
            {id ? "Buat OAuth App di GitHub" : "Create an OAuth App on GitHub"}
          </a>
        </li>
        <li>{id ? "Callback URL:" : "Callback URL:"} <code className="select-all break-all rounded bg-background px-1 py-0.5 text-foreground">{callback}</code></li>
        <li>{id ? "Isi Client ID dan Secret di .env: " : "Put the Client ID and Secret in .env: "}<code className="text-foreground">GITHUB_OAUTH_CLIENT_ID</code>, <code className="text-foreground">GITHUB_OAUTH_CLIENT_SECRET</code></li>
        <li>{id ? "Restart core." : "Restart core."}</li>
      </ol>
    </div>
  );
}

function OtherWays({ status, id, busy, run, defaultOpen }: {
  readonly status: GitHubStatus; readonly id: boolean; readonly busy: boolean; readonly defaultOpen: boolean;
  readonly run: (fn: () => Promise<Outcome>, success: string, close?: boolean) => Promise<boolean>;
}) {
  return (
    <details open={defaultOpen} className="rounded-xl border border-border/70 px-3 py-2">
      <summary className="cursor-pointer font-medium text-muted-foreground">{id ? "Cara lain" : "Other ways"}</summary>
      <div className="space-y-3 pt-3">
        {status.localGhAvailable ? (
          <Button type="button" variant="outline" size="sm" disabled={busy} className="w-full gap-1.5"
            onClick={() => void run(() => githubApi.connect({ useLocalGh: true }), id ? "GitHub terhubung lewat gh CLI." : "Connected through gh CLI.")}>
            <Terminal className="size-3.5" />
            {id ? "Pakai gh CLI di komputer ini" : "Use the gh CLI on this computer"}{status.localGhUser ? ` (@${status.localGhUser})` : ""}
          </Button>
        ) : null}
        <TokenForm id={id} busy={busy} onSubmit={(token) => run(() => githubApi.connect({ token }), id ? "GitHub terhubung." : "GitHub connected.")} />
      </div>
    </details>
  );
}

function ConnectedInfo({ status, id }: { readonly status: GitHubStatus; readonly id: boolean }) {
  if (!status.connected) return null;
  return (
    <p className="rounded-xl border border-border bg-muted/30 p-3">
      {id ? "Terhubung sebagai" : "Connected as"} <strong>@{status.user?.login}</strong>
      {status.scopes?.length ? <span className="text-muted-foreground"> · {status.scopes.join(", ")}</span> : null}
    </p>
  );
}

function DisconnectRow({ id, busy, onClick }: { readonly id: boolean; readonly busy: boolean; readonly onClick: () => void }) {
  return (
    <div className="flex justify-start border-t border-border pt-2">
      <Button type="button" variant="ghost" size="sm" disabled={busy} className="text-destructive" onClick={onClick}>
        {id ? "Putuskan" : "Disconnect"}
      </Button>
    </div>
  );
}

function TokenForm({ id, busy, onSubmit }: { readonly id: boolean; readonly busy: boolean; readonly onSubmit: (token: string) => Promise<boolean> }) {
  const [token, setToken] = React.useState("");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (token.trim() && await onSubmit(token.trim())) setToken("");
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-2">
      <label htmlFor="gh-token" className="block font-semibold">Personal Access Token</label>
      <input id="gh-token" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)}
        placeholder="github_pat_… / ghp_…" className={fieldCls} />
      <Button type="submit" size="sm" disabled={busy || !token.trim()} className="gap-1">
        {busy ? <Loader2 className="size-3 animate-spin" /> : null}{id ? "Hubungkan" : "Connect"}
      </Button>
    </form>
  );
}
