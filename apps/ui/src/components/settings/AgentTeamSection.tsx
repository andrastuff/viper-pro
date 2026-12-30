"use client";

import * as React from "react";
import { Bot } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { agentsApi, type AgentProfile, type ProfileMetric, type ProfilesView } from "@/lib/agents/api";
import { formatTokens } from "@/components/chat/tool-views/AgentToolView";
import { SettingsCard } from "./settings-ui";
import { AgentProfileForm } from "./AgentProfileForm";

type Api = Pick<typeof agentsApi, "profiles" | "saveCustom" | "metrics">;

/** Settings → Agent team (PLAN-SUBAGENTS P3): built-in and custom sub-agent profiles with their usage. */
export function AgentTeamSection({ api = agentsApi }: { readonly api?: Api }) {
  const { t } = useI18n();
  const l = t.agentTeam;
  const [view, setView] = React.useState<ProfilesView | null>(null);
  const [metrics, setMetrics] = React.useState<readonly ProfileMetric[]>([]);
  const [message, setMessage] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    void api.profiles().then((result) => { if (live && result.ok) setView(result.data); });
    void api.metrics().then((result) => { if (live && result.ok) setMetrics(result.data.profiles); });
    return () => { live = false; };
  }, [api]);
  const save = async (custom: readonly AgentProfile[]) => {
    setBusy(true);
    const result = await api.saveCustom(custom);
    setBusy(false);
    if (!result.ok) { setMessage({ ok: false, text: result.message }); return; }
    setView((current) => current && { ...current, custom: result.data.custom });
    setMessage({ ok: true, text: l.saved });
  };
  if (view === null) return null;
  return (
    <SettingsCard id="agents" icon={<Bot />} title={l.title} description={l.description}>
      <p className={view.enabled ? "text-sm text-emerald-700 dark:text-emerald-400" : "text-sm text-muted-foreground"}>
        {view.enabled ? l.enabled : l.disabled}</p>
      <h3 className="mt-4 text-sm font-medium">{l.builtin}</h3>
      <ProfileList profiles={view.builtin} metrics={metrics} />
      <h3 className="mt-4 text-sm font-medium">{l.custom}</h3>
      {view.custom.length === 0 ? <p className="text-sm text-muted-foreground">{l.noCustom}</p>
        : <ProfileList profiles={view.custom} metrics={metrics}
          onRemove={(name) => void save(view.custom.filter((profile) => profile.name !== name))} />}
      {view.skills && view.skills.length > 0 ? <>
        <h3 className="mt-4 text-sm font-medium">{l.fromSkills}</h3>
        <ProfileList profiles={view.skills} metrics={metrics} />
      </> : null}
      {message ? <p role="status" className={message.ok ? "mt-2 text-sm text-emerald-700 dark:text-emerald-400" : "mt-2 text-sm text-destructive"}>{message.text}</p> : null}
      <div className="mt-3"><AgentProfileForm tools={view.tools} busy={busy} onSubmit={(profile) => void save([...view.custom, profile])} /></div>
    </SettingsCard>
  );
}

/** The share of completed runs stays strict; partial runs are listed after it with their reason. */
function metricText(metric: ProfileMetric, l: ReturnType<typeof useI18n>["t"]["agentTeam"], locale: Parameters<typeof formatTokens>[1]): string {
  const total = l.metrics(metric.runs, Math.round(metric.successRate * 100), metric.avgTokens === null ? null : formatTokens(metric.avgTokens, locale));
  const partial = (["answered", "unconfirmed", "limit"] as const).flatMap((kind) => {
    const count = metric.partial?.[kind] ?? 0;
    return count > 0 ? [l.partialRuns[kind](count)] : [];
  });
  return [total, ...partial].join(" · ");
}

function ProfileList({ profiles, metrics, onRemove }: {
  readonly profiles: readonly AgentProfile[]; readonly metrics: readonly ProfileMetric[]; readonly onRemove?: (name: string) => void;
}) {
  const { t, locale } = useI18n();
  const l = t.agentTeam;
  return (
    <ul className="mt-1 divide-y divide-border rounded-xl border border-border">
      {profiles.map((profile) => {
        const metric = metrics.find((item) => item.profile === profile.name);
        return (
          <li key={profile.name} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{profile.name}</span>
                <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">{l.tiers[profile.tier] ?? profile.tier}</span>
                {"skill" in profile ? <span className="rounded bg-sky-500/10 px-1.5 py-0.5 text-[11px] text-sky-700 dark:text-sky-400">{l.skillSource(String(profile.skill))}</span> : null}
                {profile.writes ? <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] text-amber-700 dark:text-amber-400">{l.writer}</span> : null}
              </div>
              <p className="text-muted-foreground">{profile.description}</p>
              <p className="text-xs text-muted-foreground">{metric ? metricText(metric, l, locale) : l.noRuns}</p>
            </div>
            {onRemove ? <Button type="button" variant="outline" size="sm" onClick={() => onRemove(profile.name)}>{l.remove}</Button> : null}
          </li>
        );
      })}
    </ul>
  );
}
