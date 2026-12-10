"use client";

import * as React from "react";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import type { ChatMessage } from "@/lib/chat/types";
import { approvalFrom, isTerminalStatus } from "@/lib/chat/http-mapping";
import { startVisiblePoll } from "@/lib/page-visibility";
import { createViperClient } from "@/lib/viper/client";
import { readBrowserToken } from "@/lib/auth/session";
import type { ApprovalView } from "@/lib/viper/types";
import { agentResult } from "./tool-views/AgentToolView";

const POLL_MS = 3000;
/** While no sub-agent waits for a decision the poll relaxes to this ceiling (a new approval is still seen within it). */
const POLL_MAX_MS = 9000;
type Client = Pick<ReturnType<typeof createViperClient>, "run" | "decideApproval">;
interface ChildApproval { readonly profile: string; readonly view: ApprovalView }

/** Sub-agent run ids started in this answer (from agent_spawn results). */
export function childAgents(message: ChatMessage): { id: string; profile: string }[] {
  return message.tools.filter((tool) => tool.name === "agent_spawn")
    .flatMap((tool) => agentResult(tool).agents.map((agent) => ({ id: agent.id, profile: agent.profile })));
}

/**
 * Pending approvals of the given sub-agent runs, read in parallel; a run that cannot be read is skipped, not fatal.
 * Runs found in a terminal state are added to `finished` and not requested again by later calls with the same set.
 */
export async function childApprovals(
  client: Pick<Client, "run">,
  children: readonly { id: string; profile: string }[],
  finished: Set<string> = new Set(),
) {
  const snapshots = await Promise.all(children.filter((child) => !finished.has(child.id)).map(async (child) => {
    const snapshot = await client.run(child.id).catch(() => null);
    if (snapshot?.status && isTerminalStatus(snapshot.status)) finished.add(child.id);
    return { child, snapshot };
  }));
  const found: ChildApproval[] = [];
  for (const { child, snapshot } of snapshots) {
    for (const view of snapshot?.pendingApprovals ?? []) if (view.status === "pending") found.push({ profile: child.profile, view });
  }
  return found;
}

/**
 * Approvals asked by sub-agents (PLAN-SUBAGENTS §6.3). The parent run waits for its sub-agents without an event of
 * its own, so while the answer is running this polls the sub-agent runs and lets the user decide here.
 */
export function SubAgentApprovals({ message, client }: { readonly message: ChatMessage; readonly client?: Client }) {
  const { state } = useChat();
  const api = React.useMemo<Client>(() => client ?? createViperClient({ baseUrl: process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api", getToken: readBrowserToken }), [client]);
  const children = childAgents(message);
  const key = children.map((child) => child.id).join(",");
  // Only the answer being produced right now can wait on a sub-agent; older answers in the history never poll.
  const isLatest = state.messages[state.messages.length - 1]?.id === message.id;
  const active = state.status === "running" && key !== "" && isLatest;
  const [pending, setPending] = React.useState<ChildApproval[]>([]);
  React.useEffect(() => {
    if (!active) return;
    let stopped = false;
    const finished = new Set<string>();
    const poll = async () => {
      const found = await childApprovals(api, children, finished);
      if (!stopped) setPending(found);
      return found.length > 0; // false = nothing waits: the poll backs off
    };
    const stop = startVisiblePoll(poll, POLL_MS, POLL_MAX_MS);
    void poll();
    return () => { stopped = true; stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` captures the children list
  }, [active, key, api]);
  if (!active || pending.length === 0) return null; // a finished run's old approvals are never shown
  const decided = (id: string) => setPending((items) => items.filter((item) => item.view.approvalId !== id));
  return <div className="space-y-2 pt-1">{pending.map((item) => <ChildApprovalCard key={item.view.approvalId} item={item} api={api} onDone={decided} />)}</div>;
}

function ChildApprovalCard({ item, api, onDone }: { readonly item: ChildApproval; readonly api: Client; readonly onDone: (id: string) => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = React.useState(false);
  const approval = approvalFrom(item.view);
  const decide = async (decision: "accept" | "reject") => {
    setBusy(true);
    try { await api.decideApproval(item.view.approvalId, item.view.revision, item.view.proposal, decision); onDone(item.view.approvalId); }
    catch { onDone(item.view.approvalId); } // expired or already decided: the next poll shows what still waits
    finally { setBusy(false); }
  };
  return (
    <div role="alert" className="rounded-2xl border border-border bg-background p-4 shadow-sm" data-testid="sub-agent-approval">
      <div className="flex items-center gap-2">
        <ShieldCheck className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <span className="text-sm font-medium">{t.approval.title}</span>
        <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{t.agents.from(item.profile)} · {approval.toolTitle}</span>
      </div>
      {approval.summary ? <p className="mt-2 text-sm">{approval.summary}</p> : null}
      <pre className="mt-2 max-h-40 overflow-auto rounded bg-muted/40 p-2 text-xs">{JSON.stringify(approval.arguments, null, 2)}</pre>
      <div className="mt-3 flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void decide("reject")}>{t.approval.reject}</Button>
        <Button type="button" size="sm" disabled={busy} onClick={() => void decide("accept")}>{t.approval.accept}</Button>
      </div>
    </div>
  );
}
