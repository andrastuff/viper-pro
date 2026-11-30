"use client";

import { useChat, useAgentActivity } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import type { ChatMessage } from "@/lib/chat/types";
import { agentResult } from "./tool-views/AgentToolView";
import { emptyActivity, terminalAgent } from "@/lib/agents/activity";
import type { AgentActivity } from "@/lib/agents/activity";

const eventId: Record<string, string> = {
  "run.queued": "Antre", "run.started": "Tugas dimulai", "step.started": "Memproses langkah",
  "tool.started": "Menjalankan tool", "tool.completed": "Tool selesai", "tool.failed": "Tool gagal",
  "approval.required": "Menunggu persetujuan", "run.input_required": "Menunggu input",
  "run.completed": "Selesai", "run.partial": "Selesai sebagian", "run.failed": "Gagal", "run.cancelled": "Dibatalkan",
};
const eventEn: Record<string, string> = {
  "run.queued": "Queued", "run.started": "Task started", "step.started": "Processing step",
  "tool.started": "Running tool", "tool.completed": "Tool completed", "tool.failed": "Tool failed",
  "approval.required": "Waiting for approval", "run.input_required": "Waiting for input",
  "run.completed": "Completed", "run.partial": "Partial", "run.failed": "Failed", "run.cancelled": "Cancelled",
};
function connectionLabel(connected: boolean | undefined, locale: string) {
  if (connected === undefined) return locale === "id" ? "Menghubungkan pemantauan" : "Connecting monitoring";
  if (locale === "id") return connected ? "Stream terhubung" : "Pemantauan terputus; mencoba lagi";
  return connected ? "Stream connected" : "Monitoring disconnected; retrying";
}

export function SubAgentActivity({ message }: { readonly message: ChatMessage }) {
  const { state } = useChat();
  const { locale } = useI18n();
  const children = [...new Map(message.tools.filter((tool) => tool.name === "agent_spawn")
    .flatMap((tool) => agentResult(tool).agents).map((agent) => [agent.id, agent])).values()];
  const active = state.status !== "idle" && !terminalAgent(state.status) && (message.streaming || (message.activity !== undefined && message.activity.endedAt === undefined));
  if (!children.length) return null;
  return <section aria-label={locale === "id" ? "Aktivitas sub-agent" : "Sub-agent activity"} className="space-y-2">
    {children.map((agent) => <AgentActivityCard key={agent.id} id={agent.id} name={agent.key || agent.profile} active={active} />)}
  </section>;
}

function AgentActivityCard({ id, name, active }: { readonly id: string; readonly name: string; readonly active: boolean }) {
  const observed = useAgentActivity(id, active);
  if (!observed && !active) return null;
  const activity = observed?.activity ?? emptyActivity();
  return <AgentActivityView activity={activity} connected={observed?.connected} name={name} active={active} />;
}

function AgentActivityView({ activity, connected, name, active }: {
  readonly activity: AgentActivity; readonly connected?: boolean; readonly name: string; readonly active: boolean;
}) {
  const { t, locale } = useI18n();
  const status = t.agents.status[activity.status] || (locale === "id" ? "Memuat aktivitas" : "Loading activity");
  const connection = connectionLabel(connected, locale);
  return <details className="rounded-lg border border-border bg-card px-3 py-2 text-xs">
    <summary className="cursor-pointer space-y-1">
      <span className="font-medium">{name}</span><span className="ml-2 text-muted-foreground">{status}</span>
      <LatestActivity activity={activity} locale={locale} />
      {active && !terminalAgent(activity.status) ? <span className="block text-muted-foreground">{connection}</span> : null}
    </summary>
    <AgentHistory activity={activity} locale={locale} />
  </details>;
}

function LatestActivity({ activity, locale }: { readonly activity: AgentActivity; readonly locale: string }) {
  const labels = locale === "id" ? eventId : eventEn;
  const latest = activity.history.at(-1);
  return <>
    {latest ? <span className="block break-words">{labels[latest.kind]}{latest.tool ? ` · ${latest.tool}` : ""}</span> : null}
    {activity.updatedAt !== undefined ? <span className="block text-muted-foreground">{locale === "id" ? "Aktivitas terakhir" : "Last activity"}: {new Date(activity.updatedAt).toLocaleTimeString(locale)}</span> : null}
  </>;
}

function AgentHistory({ activity, locale }: { readonly activity: AgentActivity; readonly locale: string }) {
  const labels = locale === "id" ? eventId : eventEn;
  return <ol className="mt-2 space-y-1 border-t border-border pt-2" aria-label={locale === "id" ? "Riwayat aktivitas" : "Activity history"}>
    {activity.history.map((item) => <li key={item.id} className="break-words">
      {item.at !== undefined ? <time className="mr-2 text-muted-foreground">{new Date(item.at).toLocaleTimeString(locale)}</time> : null}
      {labels[item.kind]}{item.tool ? ` · ${item.tool}` : ""}
    </li>)}
  </ol>;
}
