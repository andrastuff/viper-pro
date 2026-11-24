"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import type { AgentProfile, AgentTier } from "@/lib/agents/api";

const TIERS: readonly AgentTier[] = ["fast", "balanced", "deep", "parent"];
const EMPTY: AgentProfile = { name: "", description: "", instructions: "", tier: "fast", tools: [] };
const input = "w-full rounded-lg border border-border bg-background px-3 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** New custom profile. Validation happens in core (the one source of truth); its message is shown by the caller. */
export function AgentProfileForm({ tools, busy, onSubmit }: {
  readonly tools: readonly string[]; readonly busy: boolean; readonly onSubmit: (profile: AgentProfile) => void;
}) {
  const { t } = useI18n();
  const l = t.agentTeam;
  const [draft, setDraft] = React.useState<AgentProfile>(EMPTY);
  const set = (patch: Partial<AgentProfile>) => setDraft((current) => ({ ...current, ...patch }));
  const toggle = (tool: string) => {
    const current = draft.tools ?? [];
    set({ tools: current.includes(tool) ? current.filter((item) => item !== tool) : [...current, tool] });
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    onSubmit({ ...draft, name: draft.name.trim(), ...(draft.writes ? { writes: true } : { writes: undefined }) });
  };
  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl border border-border p-3" data-testid="agent-profile-form">
      <label className="block space-y-1 text-sm"><span>{l.name}</span>
        <input className={input} value={draft.name} onChange={(e) => set({ name: e.target.value })} required /></label>
      <label className="block space-y-1 text-sm"><span>{l.profileDescription}</span>
        <input className={input} value={draft.description} onChange={(e) => set({ description: e.target.value })} required /></label>
      <label className="block space-y-1 text-sm"><span>{l.instructions}</span>
        <textarea className={input} rows={3} value={draft.instructions} onChange={(e) => set({ instructions: e.target.value })} required /></label>
      <label className="block space-y-1 text-sm"><span>{l.tier}</span>
        <select className={input} value={draft.tier} onChange={(e) => set({ tier: e.target.value as AgentTier })}>
          {TIERS.map((tier) => <option key={tier} value={tier}>{l.tiers[tier]}</option>)}
        </select></label>
      <fieldset className="space-y-1 text-sm"><legend>{l.tools}</legend>
        <div className="grid max-h-40 grid-cols-1 gap-1 overflow-auto rounded-lg border border-border p-2 sm:grid-cols-2">
          {tools.map((tool) => (
            <label key={tool} className="flex items-center gap-2 font-mono text-xs">
              <input type="checkbox" checked={(draft.tools ?? []).includes(tool)} onChange={() => toggle(tool)} />{tool}
            </label>
          ))}
        </div></fieldset>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={draft.writes === true} onChange={(e) => set({ writes: e.target.checked })} />
        <span>{l.writes}<span className="block text-xs text-muted-foreground">{l.writesHint}</span></span>
      </label>
      <div className="flex justify-end"><Button type="submit" size="sm" disabled={busy}>{l.add}</Button></div>
    </form>
  );
}
