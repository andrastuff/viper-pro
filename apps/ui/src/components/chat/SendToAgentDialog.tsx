"use client";

import * as React from "react";
import { Calendar, CheckCircle2, Inbox, Loader2, SendHorizontal } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { MAX_AGENT_TASK_LENGTH, permanentAgentsApi, type PersistentAgent } from "@/lib/agents/api";
import { useAgentSend } from "./use-agent-send";
import { openSettingsTab } from "@/lib/settings/navigation";

interface SendToAgentDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly initialPrompt: string;
}

function useAgentList(errorLabel: string) {
  const [agents, setAgents] = React.useState<PersistentAgent[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let active = true;
    void permanentAgentsApi.list().then((res) => {
      if (!active) return;
      if (res.ok) setAgents(res.data.agents);
      else setError(res.message || errorLabel);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [errorLabel]);

  return { agents, loading, error };
}

function AgentEmptyState({ onOpenSettings }: { readonly onOpenSettings: () => void }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-border/70 bg-muted/30 p-6 text-center">
      <Inbox className="size-10 text-muted-foreground/60" />
      <div>
        <p className="text-sm font-medium">{t.sendToAgent.noAgents}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {t.sendToAgent.createAgent}
        </p>
      </div>
      <Button type="button" size="sm" onClick={onOpenSettings} className="mt-2">
        {t.sendToAgent.openSettings}
      </Button>
    </div>
  );
}

function AgentSuccessState({
  successAgent,
  onOpenSettings,
  onClose,
}: {
  readonly successAgent: string;
  readonly onOpenSettings: () => void;
  readonly onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-6 text-center">
      <CheckCircle2 className="size-10 text-emerald-500" />
      <div>
        <h4 className="text-sm font-semibold">{t.sendToAgent.success(successAgent)}</h4>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <Button type="button" size="sm" variant="outline" onClick={onOpenSettings}>
          {t.sendToAgent.viewInbox}
        </Button>
        <Button type="button" size="sm" onClick={onClose}>
          {t.nav.close}
        </Button>
      </div>
    </div>
  );
}

function AgentPickerField({
  agents,
  selectedAgentId,
  onSelect,
}: {
  readonly agents: readonly PersistentAgent[];
  readonly selectedAgentId: string;
  readonly onSelect: (id: string) => void;
}) {
  const { t } = useI18n();
  const selectedAgent = agents.find((a) => a.id === selectedAgentId);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="target-agent-select" className="text-xs font-medium text-foreground">{t.sendToAgent.select}</label>
      <select
        id="target-agent-select"
        value={selectedAgentId}
        onChange={(e) => onSelect(e.target.value)}
        className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none transition focus-visible:ring-2 focus-visible:ring-ring"
      >
        {agents.map((agent) => (
          <option key={agent.id} value={agent.id}>{agent.name}</option>
        ))}
      </select>
      {selectedAgent?.instructions && (
        <div className="rounded-md border border-border/50 bg-muted/30 px-2.5 py-1.5 text-[11px] text-muted-foreground">
          <span className="font-semibold text-foreground/80">{t.sendToAgent.role} </span>
          <span className="line-clamp-2">{selectedAgent.instructions}</span>
        </div>
      )}
    </div>
  );
}

function ScheduleField({
  dueAt,
  onChange,
}: {
  readonly dueAt: string;
  readonly onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="agent-task-schedule" className="flex items-center gap-1.5 text-xs font-medium text-foreground">
        <Calendar className="size-3.5" />
        <span>{t.sendToAgent.schedule}</span>
      </label>
      <div className="flex items-center gap-2">
        <input
          id="agent-task-schedule"
          type="datetime-local"
          value={dueAt}
          onChange={(e) => onChange(e.target.value)}
          className="flex-1 rounded-lg border border-border bg-background px-3 py-1.5 text-sm outline-none transition focus-visible:ring-2 focus-visible:ring-ring"
        />
        {dueAt && (
          <Button type="button" size="sm" variant="ghost" onClick={() => onChange("")}>{t.sendToAgent.clearSchedule}</Button>
        )}
      </div>
      <p className="text-[11px] text-muted-foreground">{t.sendToAgent.scheduleHint}</p>
    </div>
  );
}

function AgentSendFormFooter({
  sending,
  disabled,
  onClose,
}: {
  readonly sending: boolean;
  readonly disabled: boolean;
  readonly onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="mt-2 flex items-center justify-end gap-2 border-t border-border/60 pt-2">
      <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={sending}>{t.sendToAgent.cancel}</Button>
      <Button type="submit" size="sm" disabled={disabled}>
        {sending ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : <SendHorizontal className="mr-1.5 size-3.5" />}
        <span>{sending ? t.sendToAgent.sending : t.sendToAgent.send}</span>
      </Button>
    </div>
  );
}

interface AgentFormProps {
  readonly agents: readonly PersistentAgent[];
  readonly initialPrompt: string;
  readonly onClose: () => void;
  readonly onSent: (agent: PersistentAgent) => void;
}

function AgentSendForm({ agents, initialPrompt, onClose, onSent }: AgentFormProps) {
  const { t } = useI18n();
  const [selectedAgentId, setSelectedAgentId] = React.useState(agents[0]?.id ?? "");
  const [prompt, setPrompt] = React.useState(initialPrompt);
  const [dueAt, setDueAt] = React.useState("");
  const { sending, submitError, tooLong, canSubmit, onSubmit } = useAgentSend({ agents, selectedAgentId, prompt, dueAt, onSent });

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3.5">
      {submitError && (
        <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
          {submitError}
        </div>
      )}
      <AgentPickerField agents={agents} selectedAgentId={selectedAgentId} onSelect={setSelectedAgentId} />
      <div className="flex flex-col gap-1.5">
        <label htmlFor="agent-task-prompt" className="text-xs font-medium text-foreground">{t.sendToAgent.prompt}</label>
        <textarea
          id="agent-task-prompt"
          rows={4}
          value={prompt}
          aria-invalid={tooLong}
          onChange={(e) => setPrompt(e.target.value)}
          className="w-full resize-y rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none transition focus-visible:ring-2 focus-visible:ring-ring"
        />
      </div>
      {tooLong && <p role="alert" className="text-xs text-destructive">{t.sendToAgent.tooLong(MAX_AGENT_TASK_LENGTH)}</p>}
      <ScheduleField dueAt={dueAt} onChange={setDueAt} />
      <AgentSendFormFooter sending={sending} disabled={!canSubmit} onClose={onClose} />
    </form>
  );
}

function SendToAgentDialogContent({
  onClose,
  initialPrompt,
}: {
  readonly onClose: () => void;
  readonly initialPrompt: string;
}) {
  const { t } = useI18n();
  const { agents, loading, error } = useAgentList(t.sendToAgent.error);
  const [successAgent, setSuccessAgent] = React.useState<PersistentAgent | null>(null);

  const onOpenSettings = () => {
    onClose();
    openSettingsTab("agents", successAgent?.id);
  };

  if (loading) {
    return (
      <div className="flex h-40 items-center justify-center">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (error) {
    return (
      <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
        {error}
      </div>
    );
  }

  if (successAgent) {
    return <AgentSuccessState successAgent={successAgent.name} onOpenSettings={onOpenSettings} onClose={onClose} />;
  }

  if (agents.length === 0) {
    return <AgentEmptyState onOpenSettings={onOpenSettings} />;
  }

  return (
    <AgentSendForm
      agents={agents}
      initialPrompt={initialPrompt}
      onClose={onClose}
      onSent={setSuccessAgent}
    />
  );
}

export function SendToAgentDialog({ open, onClose, initialPrompt }: SendToAgentDialogProps) {
  const { t } = useI18n();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t.sendToAgent.title}
      description={t.sendToAgent.desc}
      closeLabel={t.sendToAgent.cancel}
      className="max-w-xl p-6"
    >
      {open && <SendToAgentDialogContent onClose={onClose} initialPrompt={initialPrompt} />}
    </Modal>
  );
}
