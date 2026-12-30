"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { customAgentsApi as api, type AgentFile, type AgentRun, type CustomAgent } from "@/lib/agents/custom-api";
import type { CustomAgentLabels } from "@/lib/agents/custom-labels";
import { saveBlob } from "@/lib/viper/download";
import { field } from "./CustomAgentForm";

const ENDED = new Set(["completed", "failed", "partial", "cancelled"]);
interface Line { readonly mine: boolean; readonly text: string; readonly files?: readonly AgentFile[] }

/** Sends messages as the agent's own account and follows the run until it ends or asks something. */
function useAgentChat(agent: CustomAgent, l: CustomAgentLabels) {
  const [lines, setLines] = useState<readonly Line[]>([]);
  const [conversation, setConversation] = useState<string>();
  const [runId, setRunId] = useState<string>();
  const [run, setRun] = useState<AgentRun>();
  const [error, setError] = useState("");
  const [proposals, setProposals] = useState<readonly string[]>([]);
  const question = run?.status === "waiting_for_input" ? run.question ?? "" : undefined;

  useEffect(() => {
    if (!runId) return;
    let live = true, timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      const result = await api.run(agent.id, runId!);
      if (!live) return;
      if (!result.ok) setError(result.message || l.failed);
      else {
        setError("");
        if (ENDED.has(result.data.status)) {
          setLines(current => [...current, { mine: false, text: result.data.answer || l.ended(result.data.status), files: result.data.files ?? [] }]);
          setProposals(result.data.memories ?? []);
          setRun(undefined); setRunId(undefined);
          return;
        }
        setRun(result.data);
      }
      timer = setTimeout(() => void poll(), 1500);
    }
    void poll();
    return () => { live = false; clearTimeout(timer); };
  }, [agent.id, runId, l]);

  async function send(message: string): Promise<boolean> {
    const asked = question !== undefined && runId ? { runId, question } : undefined;
    const result = asked ? await api.answer(agent.id, asked.runId, message) : await api.send(agent.id, message, conversation);
    if (!result.ok) { setError(result.message || l.failed); return false; }
    setLines(current => [...current, ...(asked?.question ? [{ mine: false, text: asked.question }] : []), { mine: true, text: message }]);
    if ("conversationId" in result.data) setConversation(result.data.conversationId as string);
    setError(""); setRun(undefined); setRunId(result.data.runId);
    return true;
  }
  async function act(work: Promise<{ readonly ok: boolean; readonly message?: string }>) {
    const result = await work;
    if (!result.ok) setError(result.message || l.failed);
    return result.ok;
  }
  const dismiss = (text: string) => setProposals(current => current.filter(item => item !== text));
  async function download({ name, link }: AgentFile) {
    const blob = await api.file(agent.id, link);
    if (blob) saveBlob(blob, name); else setError(l.fileFailed);
  }
  return { lines, runId, question, approvals: run?.approvals ?? [], error, proposals, dismiss, send, act, download };
}

/** A small chat with the agent: the way to try it, and to use one without a Telegram bot. */
export function CustomAgentChat({ agent, l, remembered }: { readonly agent: CustomAgent; readonly l: CustomAgentLabels; readonly remembered: () => void }) {
  const { lines, runId, question, approvals, error, proposals, dismiss, send, act, download } = useAgentChat(agent, l);
  const [text, setText] = useState("");
  const busy = runId !== undefined && question === undefined;
  return (
    <section aria-label={l.test} className="space-y-2 rounded-xl border border-border p-3 text-sm">
      <h4 className="font-medium">{l.test}</h4>
      {lines.length > 0 && <ul className="max-h-80 space-y-2 overflow-y-auto">
        {lines.map((line, index) => <li key={index} className={line.mine ? "rounded-lg bg-muted p-2" : "rounded-lg border border-border p-2"}>
          <span className="block text-xs text-muted-foreground">{line.mine ? l.you : agent.name}</span>
          <span className="whitespace-pre-wrap break-words">{line.text}</span>
          {line.files?.map(file => <Button key={file.link} type="button" size="sm" variant="outline" className="mr-2 mt-2" onClick={() => void download(file)}>{file.name}</Button>)}</li>)}
      </ul>}
      {busy && <p role="status" className="flex items-center justify-between text-muted-foreground">{l.working}
        <Button type="button" size="sm" variant="ghost" onClick={() => void act(api.cancel(agent.id, runId))}>{l.stop}</Button></p>}
      {question && <p className="whitespace-pre-wrap rounded-lg border border-border p-2">{question}</p>}
      {runId && approvals.map(item => <div key={item.id} className="space-y-2 rounded-lg bg-amber-500/10 p-2">
        <p>{l.wants(item.tool)}</p>
        <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-all text-xs">{item.arguments}</pre>
        <Button type="button" size="sm" onClick={() => void act(api.decide(agent.id, runId, item.id, "accept"))}>{l.approve}</Button>{" "}
        <Button type="button" size="sm" variant="outline" onClick={() => void act(api.decide(agent.id, runId, item.id, "reject"))}>{l.reject}</Button>
      </div>)}
      {proposals.map(item => <div key={item} className="space-y-2 rounded-lg bg-muted p-2">
        <p className="text-muted-foreground">{l.proposes}</p><p className="whitespace-pre-wrap break-words">{item}</p>
        <Button type="button" size="sm" onClick={() => void act(api.remember(agent.id, item)).then(ok => { if (ok) { dismiss(item); remembered(); } })}>{l.remember}</Button>{" "}
        <Button type="button" size="sm" variant="outline" onClick={() => dismiss(item)}>{l.reject}</Button>
      </div>)}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <form className="flex items-end gap-2" onSubmit={event => { event.preventDefault(); void send(text.trim()).then(sent => { if (sent) setText(""); }); }}>
        <label className="min-w-0 flex-1 space-y-1"><span>{l.message}</span>
          <textarea className={field} rows={2} required maxLength={8000} value={text} onChange={event => setText(event.target.value)} /></label>
        <Button type="submit" size="sm" disabled={busy || !text.trim()}>{l.send}</Button>
      </form>
    </section>
  );
}
