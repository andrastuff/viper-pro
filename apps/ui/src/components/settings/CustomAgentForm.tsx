"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { AgentTier } from "@/lib/agents/api";
import { customAgentsApi as api, type AgentDraft, type AgentToolChoice, type AgentsView, type CustomAgent } from "@/lib/agents/custom-api";
import type { CustomAgentLabels } from "@/lib/agents/custom-labels";

export const field = "w-full rounded-lg border border-input bg-background px-3 py-2 text-sm";
const TIERS: readonly AgentTier[] = ["parent", "fast", "balanced", "deep"];
const EMPTY: AgentDraft = { name: "", instructions: "", tools: [], tier: "parent", subAgents: [], openGroups: false, ownPrompt: false };
const toggled = (list: readonly string[], name: string) => list.includes(name) ? list.filter(item => item !== name) : [...list, name];

/** What the server may no longer offer (a removed profile or tool) is dropped, otherwise saving would be refused. */
function draftOf(agent: CustomAgent | undefined, view: AgentsView): AgentDraft {
  if (!agent) return EMPTY;
  const { name, instructions, tier, openGroups, ownPrompt } = agent;
  const offered = (names: readonly string[], choices: readonly { readonly name: string }[]) => names.filter(item => choices.some(choice => choice.name === item));
  return { name, instructions, tier, openGroups, ownPrompt, tools: offered(agent.tools, view.tools), subAgents: offered(agent.subAgents, view.subAgents) };
}

export function CustomAgentForm({ agent, view, l, saved, close }: {
  readonly agent: CustomAgent | undefined; readonly view: AgentsView; readonly l: CustomAgentLabels;
  readonly saved: (agent: CustomAgent) => void; readonly close: () => void;
}) {
  const [draft, setDraft] = useState(() => draftOf(agent, view));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (patch: Partial<AgentDraft>) => setDraft(current => ({ ...current, ...patch }));
  async function save() {
    setBusy(true);
    const result = await api.save(draft, agent?.id);
    setBusy(false);
    if (result.ok) saved(result.data); else setError(result.message || l.failed);
  }
  return (
    <form className="space-y-4 rounded-xl border border-border p-3" onSubmit={event => { event.preventDefault(); void save(); }}>
      {!agent && view.templates && view.templates.length > 0 && <label className="block space-y-1 text-sm"><span>{l.template}</span>
        <select className={field} defaultValue="" onChange={event => setDraft(view.templates?.find(item => item.id === event.target.value)?.draft ?? EMPTY)}>
          <option value="">{l.blank}</option>
          {view.templates.map(item => <option key={item.id} value={item.id}>{item.draft.name}</option>)}
        </select></label>}
      <label className="block space-y-1 text-sm"><span>{l.name}</span>
        <input className={field} required minLength={2} maxLength={80} value={draft.name} onChange={event => set({ name: event.target.value })} /></label>
      <label className="block space-y-1 text-sm"><span>{l.role}</span>
        <textarea className={field} rows={6} required minLength={10} maxLength={12_000} placeholder={l.rolePlaceholder}
          value={draft.instructions} onChange={event => set({ instructions: event.target.value })} /></label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={draft.ownPrompt} onChange={event => set({ ownPrompt: event.target.checked })} />
        <span>{l.ownPrompt}<span className="block text-xs text-muted-foreground">{l.ownPromptHint}</span></span></label>
      <label className="block space-y-1 text-sm"><span>{l.model}</span>
        <select className={field} value={draft.tier} onChange={event => set({ tier: event.target.value as AgentTier })}>
          {TIERS.map(tier => <option key={tier} value={tier}>{l.tiers[tier]}</option>)}
        </select></label>
      <ToolPicker tools={view.tools} chosen={draft.tools} l={l} onChange={tools => set({ tools })} />
      <fieldset className="space-y-1 text-sm"><legend>{l.subAgents}</legend>
        <p className="text-xs text-muted-foreground">{l.subAgentsHint}</p>
        <div className="grid max-h-40 gap-1.5 overflow-auto rounded-lg border border-border p-2">
          {view.subAgents.map(item => <Choice key={item.name} name={item.name} hint={item.description}
            checked={draft.subAgents.includes(item.name)} onToggle={() => set({ subAgents: toggled(draft.subAgents, item.name) })} />)}
        </div></fieldset>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={draft.openGroups} onChange={event => set({ openGroups: event.target.checked })} />
        <span>{l.groups}<span className="block text-xs text-muted-foreground">{l.groupsHint}</span></span></label>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={close}>{l.cancel}</Button>
        <Button type="submit" size="sm" disabled={busy}>{l.save}</Button>
      </div>
    </form>
  );
}

function ToolPicker({ tools, chosen, l, onChange }: {
  readonly tools: readonly AgentToolChoice[]; readonly chosen: readonly string[]; readonly l: CustomAgentLabels; readonly onChange: (tools: readonly string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const text = query.trim().toLowerCase();
  const visible = tools.filter(tool => !text || `${tool.name} ${tool.description}`.toLowerCase().includes(text));
  const host = tools.some(tool => tool.host && chosen.includes(tool.name));
  return (
    <fieldset className="space-y-2 text-sm"><legend>{l.tools} <span className="text-xs text-muted-foreground">({l.chosen(chosen.length)})</span></legend>
      <input type="search" aria-label={l.search} placeholder={l.search} className={field} value={query} onChange={event => setQuery(event.target.value)} />
      <div className="grid max-h-64 gap-1.5 overflow-auto rounded-lg border border-border p-2">
        {visible.length === 0 && <p className="text-xs text-muted-foreground">{l.none}</p>}
        {visible.map(tool => <Choice key={tool.name} name={tool.name} hint={tool.description} badge={tool.host ? l.host : undefined}
          checked={chosen.includes(tool.name)} onToggle={() => onChange(toggled(chosen, tool.name))} />)}
      </div>
      {host && <p role="status" className="rounded-lg bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-400">{l.hostWarning}</p>}
    </fieldset>
  );
}

function Choice({ name, hint, badge, checked, onToggle }: {
  readonly name: string; readonly hint: string; readonly badge?: string | undefined; readonly checked: boolean; readonly onToggle: () => void;
}) {
  return (
    <label className="flex items-start gap-2">
      <input type="checkbox" className="mt-0.5" aria-label={name} checked={checked} onChange={onToggle} />
      <span className="min-w-0"><span className="font-mono text-xs">{name}</span>
        {badge && <span className="ml-1.5 rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] text-amber-700 dark:text-amber-400">{badge}</span>}
        <span className="line-clamp-2 text-xs text-muted-foreground">{hint}</span></span>
    </label>
  );
}
