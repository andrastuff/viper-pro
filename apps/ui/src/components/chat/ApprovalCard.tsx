"use client";

import * as React from "react";
import { Clock, ShieldCheck, Zap } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import { updatePrefs, usePrefs } from "@/lib/prefs";
import { Button } from "@/components/ui/button";
import { SkillProposalApproval } from "./SkillProposalApproval";

function GenericApprovalView({
  summary,
  entries,
  args,
}: {
  readonly summary: string;
  readonly entries: readonly (readonly [string, unknown])[];
  readonly args: Readonly<Record<string, unknown>>;
}) {
  const { t } = useI18n();
  const [showRaw, setShowRaw] = React.useState(false);

  return (
    <>
      <p className="mt-2 break-words text-sm leading-6 text-foreground">{summary}</p>
      {entries.length > 0 ? (
        <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-2 rounded-xl bg-muted/50 p-3 text-sm">
          {entries.map(([key, value]) => (
            <div key={key} className="min-w-0">
              <dt className="text-xs font-medium text-muted-foreground">{key}</dt>
              <dd className="mt-1 max-h-48 overflow-y-auto rounded-lg border border-border/60 bg-background/80 p-2.5 font-mono text-xs whitespace-pre-wrap break-words text-foreground">
                {displayValue(value)}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      <button
        type="button"
        onClick={() => setShowRaw((v) => !v)}
        className="mt-2 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
      >
        {showRaw ? t.approval.hideJson : t.approval.showJson}
      </button>
      {showRaw ? (
        <pre className="mt-2 max-h-48 overflow-auto rounded-lg border border-border bg-muted/50 p-3 font-mono text-xs">
          {JSON.stringify(args, null, 2)}
        </pre>
      ) : null}
    </>
  );
}

function ApprovalActionButtons({
  submitting,
  expired,
  onDecide,
}: {
  readonly submitting: boolean;
  readonly expired: boolean;
  readonly onDecide: (decision: "accept" | "reject") => void;
}) {
  const { t } = useI18n();
  return (
    <div className="mt-3 flex shrink-0 items-center justify-between gap-2 border-t border-border/40 pt-3">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={submitting || expired}
        onClick={() => {
          updatePrefs({ approvalMode: "always_allow" });
          onDecide("accept");
        }}
        className="text-xs font-medium text-[var(--brand-viper)] hover:bg-[var(--brand-viper)]/10 hover:text-[var(--brand-viper)]"
        title={t.approval.modeAlwaysAllowDesc}
      >
        <Zap className="mr-1.5 size-3.5" />
        {t.approval.alwaysAllow}
      </Button>
      <div className="flex items-center gap-2">
        <Button type="button" variant="outline" size="sm" disabled={submitting || expired} onClick={() => onDecide("reject")}>
          {t.approval.reject}
        </Button>
        <Button type="button" size="sm" disabled={submitting || expired} onClick={() => onDecide("accept")}>
          {t.approval.accept}
        </Button>
      </div>
    </div>
  );
}

function SkillProposalCard({
  approval,
  submitting,
  expired,
  onDecide,
}: {
  readonly approval: NonNullable<ReturnType<typeof useChat>["state"]["approval"]>;
  readonly submitting: boolean;
  readonly expired: boolean;
  readonly onDecide: (d: "accept" | "reject") => void;
}) {
  const { t } = useI18n();
  return (
    <div role="alert" className="flex max-h-[min(38rem,75vh)] flex-col rounded-2xl border border-border bg-background p-4 shadow-md">
      <div className="flex shrink-0 items-start justify-between gap-3 mb-2">
        <div className="flex min-w-0 items-center gap-2">
          <ShieldCheck className="size-4 shrink-0 text-[var(--brand-viper)]" />
          <span className="text-sm font-semibold">{t.approval.title}</span>
        </div>
        {approval.expiresAt ? <Countdown expiresAt={approval.expiresAt} expired={expired} /> : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        <SkillProposalApproval args={approval.arguments} onDecide={onDecide} submitting={submitting} expired={expired} />
      </div>
    </div>
  );
}

/** A write action waiting for the user's decision. Every argument is shown in full; buttons lock once expired. */
export function ApprovalCard() {
  const { state, driver } = useChat();
  const { t } = useI18n();
  const { approvalMode } = usePrefs();
  const approval = state.approval;
  const [submitting, setSubmitting] = React.useState(false);
  const expired = useExpired(approval?.expiresAt ?? null);

  if (approval === null) return null;

  const decide = async (decision: "accept" | "reject") => {
    if (submitting) return;
    setSubmitting(true);
    try { await driver.decideApproval(decision); } finally { setSubmitting(false); }
  };

  const guardedNotice = approvalMode === "always_allow";

  if (approval.toolName === "skill_propose" || approval.toolTitle === "skill_propose") {
    return <SkillProposalCard approval={approval} submitting={submitting} expired={expired} onDecide={(d) => void decide(d)} />;
  }

  const entries = Object.entries(approval.arguments);

  return (
    <div role="alert" className="flex max-h-[min(32rem,65vh)] flex-col rounded-2xl border border-border bg-background p-4 shadow-sm">
      <div className="flex shrink-0 items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <ShieldCheck className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <span className="text-sm font-medium">{t.approval.title}</span>
          <span className="truncate rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{approval.toolTitle}</span>
        </div>
        {approval.expiresAt ? <Countdown expiresAt={approval.expiresAt} expired={expired} /> : null}
      </div>

      {guardedNotice ? (
        <p className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-800 dark:text-amber-300">
          Mode Selalu Izinkan aktif — aksi berisiko tinggi tetap memerlukan konfirmasi manual.
        </p>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        <GenericApprovalView summary={approval.summary} entries={entries} args={approval.arguments} />
      </div>

      <ApprovalActionButtons submitting={submitting} expired={expired} onDecide={(d) => void decide(d)} />
    </div>
  );
}

function Countdown({ expiresAt, expired }: { readonly expiresAt: number; readonly expired: boolean }) {
  const { t } = useI18n();
  const [now, setNow] = React.useState(0); // clock read in effects only (prerender-safe)
  React.useEffect(() => {
    if (expired) return;
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [expired]);
  const seconds = Math.max(0, Math.round((expiresAt - now) / 1000));
  if (now === 0 || (!expired && seconds > 600)) return null; // not yet measured, or too far away to tick
  return (
    <span className={`flex shrink-0 items-center gap-1 text-xs ${expired ? "text-destructive" : "text-muted-foreground"}`}>
      <Clock className="size-3.5" />
      {expired ? t.approval.expired : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`}
    </span>
  );
}

/** Every argument shown in full (nested values as JSON): the user must see exactly what they approve. */
function displayValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/** True once the approval deadline has passed; the engine would reject a late decision anyway. */
function useExpired(expiresAt: number | null): boolean {
  const [now, setNow] = React.useState(0); // clock read in effects only (prerender-safe)
  React.useEffect(() => {
    if (expiresAt === null) return;
    const left = expiresAt - Date.now();
    if (left > 2_147_483_647) return; // setTimeout overflows above ~24.8 days
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, left)); // also refreshes an already-past deadline
    return () => clearTimeout(timer);
  }, [expiresAt]);
  return expiresAt !== null && now >= expiresAt;
}
