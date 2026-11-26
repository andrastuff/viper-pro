"use client";

import * as React from "react";
import { useI18n } from "@/lib/i18n";
import { MAX_AGENT_TASK_LENGTH, newTaskRequestId, permanentAgentsApi, type PersistentAgent } from "@/lib/agents/api";

interface AgentSendInput {
  readonly agents: readonly PersistentAgent[];
  readonly selectedAgentId: string;
  readonly prompt: string;
  /** datetime-local value; empty = run now. */
  readonly dueAt: string;
  readonly onSent: (agent: PersistentAgent) => void;
}

/** Sending a task to a persistent agent: validation, an idempotent request id, and the error state. */
export function useAgentSend({ agents, selectedAgentId, prompt, dueAt, onSent }: AgentSendInput) {
  const { t } = useI18n();
  const [sending, setSending] = React.useState(false);
  const [submitError, setSubmitError] = React.useState<string | null>(null);
  const request = React.useRef<{ payload: string; id: string } | null>(null);
  const selectedAgent = agents.find((a) => a.id === selectedAgentId);
  const text = prompt.trim();
  const tooLong = text.length > MAX_AGENT_TASK_LENGTH;

  /** Same agent, prompt and time = same request id, so a retry after a lost response never queues the task twice. */
  const requestId = (payload: string) => {
    if (request.current?.payload !== payload) request.current = { payload, id: newTaskRequestId() };
    return request.current.id;
  };
  const send = async (agent: PersistentAgent, schedule: Date | undefined) => {
    setSending(true);
    setSubmitError(null);
    const res = await permanentAgentsApi.send(agent.id, {
      requestId: requestId(JSON.stringify([agent.id, text, schedule?.toISOString()])), prompt: text,
      ...(schedule ? { dueAt: schedule.toISOString() } : {}),
    });
    setSending(false);
    if (res.ok) onSent(agent);
    else setSubmitError(res.message || t.sendToAgent.error);
  };
  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedAgent || !text || tooLong || sending) return;
    const schedule = dueAt ? new Date(dueAt) : undefined;
    if (schedule && !Number.isFinite(schedule.getTime())) { setSubmitError(t.sendToAgent.invalidSchedule); return; }
    await send(selectedAgent, schedule);
  };
  const canSubmit = Boolean(selectedAgent) && text !== "" && !tooLong && !sending;
  return { sending, submitError, tooLong, canSubmit, onSubmit };
}
