"use client";

import { Bot, CircleCheck, CircleX, Clock, Loader2 } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { ToolActivity } from "@/lib/chat/types";
import { cn } from "@/lib/utils";

/** Native sub-agent tools of the engine (PLAN-SUBAGENTS §11). */
const AGENT_TOOLS = new Set(["agent_spawn", "agent_wait", "agent_status", "agent_cancel"]);
export const isAgentTool = (tool: ToolActivity) => AGENT_TOOLS.has(tool.name);

interface AgentEntry { readonly id: string; readonly key: string; readonly profile: string; readonly status: string; readonly report?: string;
  readonly model?: string; readonly tokens?: number }

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function entry(value: unknown): AgentEntry | undefined {
  const item = record(value);
  if (!item || typeof item.id !== "string") return undefined;
  return { id: item.id, key: String(item.key ?? ""), profile: String(item.profile ?? ""), status: String(item.status ?? ""),
    ...(typeof item.report === "string" ? { report: item.report } : {}),
    ...(typeof item.model === "string" ? { model: item.model } : {}), ...(typeof item.tokens === "number" ? { tokens: item.tokens } : {}) };
}
function entries(value: unknown): AgentEntry[] {
  return Array.isArray(value) ? value.flatMap((item) => { const found = entry(item); return found ? [found] : []; }) : [];
}

/** Reads the engine's JSON result: spawn -> { agent }, wait -> { reports, stillRunning }, status -> { agents }, cancel -> { cancelled }. */
export function agentResult(tool: ToolActivity) {
  const data = record(tool.resultData) ?? {};
  const spawned = entry(data.agent);
  return {
    agents: spawned ? [spawned] : [...entries(data.reports), ...entries(data.agents), ...entries(data.cancelled)],
    stillRunning: typeof data.stillRunning === "number" ? data.stillRunning : 0,
    error: typeof data.error === "string" ? data.error : undefined,
  };
}

/** Collects latest known sub-agent statuses across wait/status/cancel results and unique spawned IDs. */
export function collectSubAgents(tools: readonly ToolActivity[]) {
  const ids = new Set<string>();
  const statuses = new Map<string, string>();
  for (const tool of tools) {
    if (!isAgentTool(tool)) continue;
    for (const agent of agentResult(tool).agents) {
      if (tool.name === "agent_spawn") ids.add(agent.id);
      else statuses.set(agent.id, agent.status);
    }
  }
  return { count: ids.size, statuses };
}

function StatusBadge({ status }: { readonly status: string }) {
  const { t } = useI18n();
  const done = status === "completed";
  const bad = status === "failed" || status === "cancelled";
  const busy = status === "running" || status === "queued";
  const Icon = done ? CircleCheck : bad ? CircleX : busy ? Loader2 : Clock;
  return (
    <span className={cn("inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px]",
      done ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : bad ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground")}>
      <Icon className={cn("size-3", busy && "animate-spin")} />
      {t.agents.status[status] ?? status}
    </span>
  );
}

/** Tool detail card inside the main timeline for inspecting sub-agent calls. */
export function AgentToolView({ tool, agentStatuses }: {
  readonly tool: ToolActivity; readonly agentStatuses?: ReadonlyMap<string, string>;
}) {
  const { t } = useI18n();
  const { agents, stillRunning, error } = agentResult(tool);
  const title = tool.name === "agent_spawn" ? t.agents.started : tool.name === "agent_wait" ? t.agents.reports
    : tool.name === "agent_cancel" ? t.agents.cancelled : t.agents.overview;
  const task = tool.name === "agent_spawn" && typeof tool.arguments?.task === "string" ? tool.arguments.task : undefined;
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card" data-testid="agent-tool-view">
      <div className="flex items-center gap-2 border-b border-border bg-muted/40 px-3 py-1.5 text-xs font-medium">
        <Bot className="size-3.5 text-muted-foreground" />{title}
      </div>
      {error ? <p className="px-3 py-2 text-xs text-destructive">{error}</p> : null}
      <ul className="divide-y divide-border">
        {agents.map((agent) => {
          const status = tool.name === "agent_spawn" ? (agentStatuses?.get(agent.id) ?? agent.status) : agent.status;
          return (
            <li key={agent.id} className="space-y-1.5 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{agent.profile}</span>
                {agent.key ? <span className="font-mono text-muted-foreground">{agent.key}</span> : null}
                <StatusBadge status={status} />
                <Usage agent={agent} />
              </div>
              {task ? <p className="line-clamp-3 text-muted-foreground"><span className="font-medium">{t.agents.task}: </span>{task}</p> : null}
              {tool.name === "agent_wait" ? (
                <p className="max-h-64 overflow-auto whitespace-pre-wrap text-foreground/90">{agent.report || t.agents.noReport}</p>
              ) : null}
            </li>
          );
        })}
      </ul>
      <TotalUsage agents={agents} />
      {stillRunning > 0 ? <p className="border-t border-border px-3 py-1.5 text-xs text-muted-foreground">{t.agents.stillRunning(stillRunning)}</p> : null}
    </div>
  );
}

/** Compact token count in the UI language, e.g. "41,6 rb" / "41.6K". */
export function formatTokens(tokens: number, locale: string): string {
  return new Intl.NumberFormat(locale === "id" ? "id-ID" : "en-US", { notation: "compact", maximumFractionDigits: 1 }).format(tokens);
}

function Usage({ agent }: { readonly agent: AgentEntry }) {
  const { t, locale } = useI18n();
  if (agent.model === undefined && agent.tokens === undefined) return null;
  const parts = [agent.model, agent.tokens === undefined ? undefined : t.agents.tokens(formatTokens(agent.tokens, locale))].filter(Boolean);
  return <span className="text-[11px] text-muted-foreground">{parts.join(" · ")}</span>;
}

function TotalUsage({ agents }: { readonly agents: readonly AgentEntry[] }) {
  const { t, locale } = useI18n();
  const counted = agents.filter((agent) => agent.tokens !== undefined);
  if (counted.length < 2) return null;
  const total = counted.reduce((sum, agent) => sum + (agent.tokens ?? 0), 0);
  return <p className="border-t border-border px-3 py-1.5 text-xs text-muted-foreground">{t.agents.total(formatTokens(total, locale))}</p>;
}
