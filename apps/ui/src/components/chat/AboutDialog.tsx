"use client";

import * as React from "react";
import { X } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { ViperIcon } from "@/components/ui/viper-icon";
import { FALLBACK_CHANGELOG, type ChangelogPayload, type ChangelogRelease } from "@/lib/changelog";
import { accountApi, type AccountView } from "@/lib/auth/account-api";
import { standaloneAuth } from "@/lib/auth/session";
import { isProEdition } from "@/lib/edition";
import { useI18n } from "@/lib/i18n";

export interface AboutDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

const DEFAULT_PAYLOAD: ChangelogPayload = {
  latestVersion: FALLBACK_CHANGELOG[0]!.version,
  latestStatus: FALLBACK_CHANGELOG[0]!.status ?? "Stable",
  releases: FALLBACK_CHANGELOG,
  source: "fallback",
};

function useAboutData(open: boolean) {
  const [payload, setPayload] = React.useState<ChangelogPayload>(DEFAULT_PAYLOAD);
  const [account, setAccount] = React.useState<AccountView | null>(null);
  const [fetched, setFetched] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    let active = true;
    void fetch("/api/changelog", { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<ChangelogPayload>) : null))
      .then((data) => { if (active && data?.releases?.length) setPayload(data); })
      .catch(() => {})
      .finally(() => { if (active) setFetched(true); });

    if (standaloneAuth()) {
      void accountApi.load()
        .then((result) => { if (active && result.ok) setAccount(result.data); })
        .catch(() => {});
    }
    return () => { active = false; };
  }, [open]);

  return { payload, account, loading: open && !fetched };
}

function AboutHeader({ appName, version, status, date, closeLabel, onClose }: {
  readonly appName: string;
  readonly version: string;
  readonly status: string;
  readonly date?: string;
  readonly closeLabel: string;
  readonly onClose: () => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-border/70 px-6 py-5">
      <div className="flex items-center gap-3.5 min-w-0">
        <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[var(--brand-viper)] text-white shadow-xs">
          <ViperIcon size={18} />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[15px] font-semibold tracking-tight text-foreground">{appName}</h2>
            <span className="font-mono text-xs text-muted-foreground">v{version}</span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-foreground">
              <span aria-hidden className="size-1.5 rounded-full bg-emerald-500" />
              {status}
            </span>
          </div>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {date ? `Build ${date}` : "Autonomous Engineering Workspace"}
          </p>
        </div>
      </div>
      <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label={closeLabel} className="-mr-2 -mt-1 size-8 shrink-0 text-muted-foreground">
        <X className="size-4" />
      </Button>
    </div>
  );
}

function RuntimeStrip({ account, en }: { readonly account: AccountView; readonly en: boolean }) {
  const pyText = account.about.python ? (en ? "Ready" : "Tersedia") : (en ? "Unavailable" : "Tidak tersedia");
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-b border-border/60 bg-muted/25 px-6 py-2.5 text-xs text-muted-foreground">
      <div className="flex items-center gap-1.5">
        <span>Database</span>
        <span className="font-mono font-medium capitalize text-foreground">{account.about.database}</span>
      </div>
      <span aria-hidden className="text-border">·</span>
      <div className="flex items-center gap-1.5">
        <span>Python</span>
        <span className="font-medium text-foreground">{pyText}</span>
      </div>
    </div>
  );
}

function ReleaseEntry({ release }: { readonly release: ChangelogRelease }) {
  return (
    <article className="space-y-4">
      <div className="flex items-baseline justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-sm font-semibold text-foreground">v{release.version}</span>
          {release.status ? <span className="text-xs text-muted-foreground">{release.status}</span> : null}
        </div>
        {release.date ? <time className="font-mono text-xs tabular-nums text-muted-foreground">{release.date}</time> : null}
      </div>
      <div className="space-y-4">
        {release.sections.map((section) => (
          <section key={section.heading} className="space-y-2">
            <h3 className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{section.heading}</h3>
            <ul className="space-y-2 border-l border-border/70 pl-3.5">
              {section.items.map((item, idx) => (
                <li key={`${section.heading}-${idx}`} className="text-[13px] leading-[1.55] text-muted-foreground">
                  {item.title ? <span className="font-medium text-foreground">{item.title} — </span> : null}
                  {item.text}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </article>
  );
}

/** Modal About minimalis yang menampilkan versi aktif, info runtime, dan catatan rilis CHANGELOG.md. */
export function AboutDialog({ open, onClose }: AboutDialogProps) {
  const { t, locale } = useI18n();
  const en = locale === "en";
  const { payload, account, loading } = useAboutData(open);
  const appName = isProEdition() ? "Viper Pro" : "Ask Viper";
  const latestDate = payload.releases[0]?.date;

  return (
    <Modal open={open} onClose={onClose} title={en ? `About ${appName}` : `Tentang ${appName}`} closeLabel={t.nav.close}
      bare className="max-w-lg max-h-[82dvh] gap-0 overflow-hidden p-0">
      <AboutHeader appName={appName} version={payload.latestVersion} status={payload.latestStatus}
        date={latestDate} closeLabel={t.nav.close} onClose={onClose} />
      {account ? <RuntimeStrip account={account} en={en} /> : null}
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">
        {payload.releases.map((release) => <ReleaseEntry key={release.version} release={release} />)}
      </div>
      <div className="flex items-center justify-between border-t border-border/70 bg-muted/20 px-6 py-3">
        <span className="font-mono text-[11px] text-muted-foreground">
          {loading ? (en ? "Loading changelog..." : "Memuat changelog...") : "CHANGELOG.md"}
        </span>
        <Button type="button" variant="outline" size="sm" onClick={onClose} className="h-8 rounded-lg px-3 text-xs">
          {t.nav.close}
        </Button>
      </div>
    </Modal>
  );
}
