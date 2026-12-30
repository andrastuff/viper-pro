"use client";

import { useCallback, useEffect, useState } from "react";
import { Bot } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmModal } from "@/components/ui/modal";
import { useI18n } from "@/lib/i18n";
import { customAgentsApi as api, type AgentsView, type CustomAgent } from "@/lib/agents/custom-api";
import { customAgentLabels, type CustomAgentLabels } from "@/lib/agents/custom-labels";
import { CustomAgentChat } from "./CustomAgentChat";
import { CustomAgentForm } from "./CustomAgentForm";
import { CustomAgentMemory } from "./CustomAgentMemory";
import { CustomAgentTelegram } from "./CustomAgentTelegram";
import { SettingsCard } from "./settings-ui";

/** Agents the administrator builds. Hidden for other accounts and on a core without this feature. */
export function CustomAgents() {
  const { locale } = useI18n();
  const l = customAgentLabels(locale);
  const { view, hidden, error, load, put, remove } = useAgents(l);
  const [selected, setSelected] = useState("");
  const [editing, setEditing] = useState<CustomAgent | "new">();
  const [removing, setRemoving] = useState<CustomAgent>();
  if (hidden) return null;
  return (
    <SettingsCard id="custom-agents" title={l.title} description={l.intro} icon={<Bot />}>
      <div className="space-y-3">
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {view && <Editor view={view} editing={editing} setEditing={setEditing} l={l} saved={agent => { put(agent); setSelected(agent.id); setEditing(undefined); }} />}
        <ul className="space-y-3">
          {view?.agents.map(agent => <AgentRow key={agent.id} agent={agent} l={l} open={selected === agent.id} changed={put} reload={() => void load()}
            toggle={() => setSelected(selected === agent.id ? "" : agent.id)} edit={() => setEditing(agent)} remove={() => setRemoving(agent)} />)}
        </ul>
      </div>
      <ConfirmModal open={removing !== undefined} onClose={() => setRemoving(undefined)} onConfirm={() => { if (removing) void remove(removing); }}
        title={l.removeTitle} description={l.removeText(removing?.name ?? "")} confirmLabel={l.remove} cancelLabel={l.cancel} />
    </SettingsCard>
  );
}

function useAgents(l: CustomAgentLabels) {
  const [view, setView] = useState<AgentsView>();
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(() => api.load().then(result => {
    if (result.ok) { setView(result.data); setError(""); }
    else if (result.status === 403 || result.status === 404) setHidden(true);
    else setError(result.message || l.failed);
  }), [l.failed]);
  useEffect(() => { void load(); }, [load]);
  const put = (agent: CustomAgent) => setView(current => current && { ...current,
    agents: current.agents.some(item => item.id === agent.id) ? current.agents.map(item => item.id === agent.id ? agent : item) : [...current.agents, agent] });
  async function remove(agent: CustomAgent) {
    const result = await api.remove(agent.id);
    if (!result.ok) return setError(result.message || l.failed);
    setView(current => current && { ...current, agents: current.agents.filter(item => item.id !== agent.id) });
  }
  return { view, hidden, error, load, put, remove };
}

function Editor({ view, editing, setEditing, saved, l }: {
  readonly view: AgentsView; readonly editing: CustomAgent | "new" | undefined; readonly l: CustomAgentLabels;
  readonly setEditing: (value: CustomAgent | "new" | undefined) => void; readonly saved: (agent: CustomAgent) => void;
}) {
  if (editing) {
    const agent = editing === "new" ? undefined : editing;
    return <CustomAgentForm key={agent?.id ?? "new"} agent={agent} view={view} l={l} saved={saved} close={() => setEditing(undefined)} />;
  }
  return <>
    <div className="flex justify-end"><Button type="button" size="sm" onClick={() => setEditing("new")}>{l.create}</Button></div>
    {view.agents.length === 0 && <p className="text-sm text-muted-foreground">{l.empty}</p>}
  </>;
}

function AgentRow({ agent, l, open, toggle, edit, remove, changed, reload }: {
  readonly agent: CustomAgent; readonly l: CustomAgentLabels; readonly open: boolean; readonly toggle: () => void; readonly edit: () => void;
  readonly remove: () => void; readonly changed: (agent: CustomAgent) => void; readonly reload: () => void;
}) {
  const [saves, setSaves] = useState(0); // a memory saved in the chat reloads the list
  return (
    <li className="space-y-3 rounded-xl border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" aria-expanded={open} className="min-w-0 text-left text-sm font-medium" onClick={toggle}>{agent.name}
          <span className="block text-xs font-normal text-muted-foreground">{l.tools}: {l.chosen(agent.tools.length)}
            {agent.telegram.connected ? ` · @${agent.telegram.bot.username}` : ""}</span></button>
        <div><Button type="button" size="sm" variant="ghost" onClick={edit}>{l.edit}</Button>
          <Button type="button" size="sm" variant="ghost" onClick={remove}>{l.remove}</Button></div>
      </div>
      {open && <><CustomAgentTelegram agent={agent} l={l} changed={changed} reload={reload} /><CustomAgentMemory key={saves} agent={agent} l={l} />
        <CustomAgentChat agent={agent} l={l} remembered={() => setSaves(count => count + 1)} /></>}
    </li>
  );
}
