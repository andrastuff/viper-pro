"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { customAgentsApi as api, type AgentResult, type CustomAgent } from "@/lib/agents/custom-api";
import type { CustomAgentLabels } from "@/lib/agents/custom-labels";
import { field } from "./CustomAgentForm";

type Props = { readonly agent: CustomAgent; readonly l: CustomAgentLabels; readonly changed: (agent: CustomAgent) => void; readonly reload: () => void };

export function CustomAgentTelegram({ agent, l, changed, reload }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const bot = agent.telegram;
  async function act<T>(work: Promise<AgentResult<T>>, done: (data: T) => void) {
    setBusy(true);
    const result = await work;
    setBusy(false);
    setError(result.ok ? "" : result.message || l.failed);
    if (result.ok) done(result.data);
  }
  return (
    <section aria-label={l.telegram} className="space-y-2 rounded-xl border border-border p-3 text-sm">
      <h4 className="font-medium">{l.telegram}</h4>
      {bot.connected ? <>
        <div className="flex flex-wrap items-center justify-between gap-2"><span>{l.connectedAs(bot.bot.username)}</span>
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void act(api.disconnect(agent.id), changed)}>{l.disconnect}</Button></div>
        {bot.lastError && <p className="text-xs text-destructive">{bot.lastError}</p>}
        {bot.chat ? <>
          <p className="text-muted-foreground">{l.paired(bot.chat.username ? `@${bot.chat.username}` : "Telegram")}</p>
          <Users key={bot.allowedUsers.join()} users={bot.allowedUsers.slice(1)} l={l} busy={busy} invalid={() => setError(l.badUsers)}
            save={ids => void act(api.allow(agent.id, ids), changed)} />
        </> : <Pairing l={l} busy={busy} reload={reload} create={done => void act(api.pair(agent.id), ({ link }) => done(link))} />}
      </> : <Connect l={l} busy={busy} connect={token => void act(api.connect(agent.id, token), changed)} />}
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </section>
  );
}

function Connect({ l, busy, connect }: { readonly l: CustomAgentLabels; readonly busy: boolean; readonly connect: (token: string) => void }) {
  const [token, setToken] = useState("");
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); connect(token.trim()); }}>
      <label className="min-w-0 flex-1 space-y-1"><span>{l.token}</span>
        <input type="password" autoComplete="off" required className={field} value={token} onChange={event => setToken(event.target.value)} /></label>
      <Button type="submit" size="sm" disabled={busy || !token.trim()}>{l.connect}</Button>
    </form>
  );
}

function Pairing({ l, busy, create, reload }: {
  readonly l: CustomAgentLabels; readonly busy: boolean; readonly create: (done: (link: string) => void) => void; readonly reload: () => void;
}) {
  const [link, setLink] = useState("");
  return (
    <div className="space-y-2"><p className="text-muted-foreground">{l.notPaired}</p>
      <div className="flex flex-wrap items-center gap-2">
        {link ? <a className="underline" href={link} target="_blank" rel="noreferrer">{l.openBot}</a>
          : <Button type="button" size="sm" disabled={busy} onClick={() => create(setLink)}>{l.pair}</Button>}
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={reload}>{l.refresh}</Button>
      </div></div>
  );
}

function Users({ users, l, busy, save, invalid }: {
  readonly users: readonly number[]; readonly l: CustomAgentLabels; readonly busy: boolean; readonly save: (ids: number[]) => void; readonly invalid: () => void;
}) {
  const [text, setText] = useState(users.join(", "));
  function submit() {
    const ids = text.split(/[\s,]+/).filter(Boolean).map(Number);
    if (ids.every(id => Number.isSafeInteger(id) && id > 0)) save(ids); else invalid();
  }
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); submit(); }}>
      <label className="min-w-0 flex-1 space-y-1"><span>{l.users}</span>
        <input inputMode="numeric" className={field} value={text} onChange={event => setText(event.target.value)} /></label>
      <Button type="submit" size="sm" variant="outline" disabled={busy}>{l.saveUsers}</Button>
    </form>
  );
}
