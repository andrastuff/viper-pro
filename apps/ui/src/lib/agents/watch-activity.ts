import type { EventStreamItem, ViperClient } from "@/lib/viper/client";
import { applyAgentEvent, emptyActivity, terminalAgent, type AgentActivity } from "./activity";

export type AgentWatchClient = Pick<ViperClient, "events" | "run">;
export interface AgentObservation { readonly activity: AgentActivity; readonly connected: boolean }

/** One abortable stream per child. Reconnect from the last durable cursor; no model calls. */
export function watchAgentActivity(api: AgentWatchClient, id: string, publish: (value: AgentObservation) => void): () => void {
  const controller = new AbortController();
  let activity = emptyActivity();
  let cursor: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const emit = (connected: boolean) => { if (!controller.signal.aborted) publish({ activity, connected }); };
  const accept = (item: EventStreamItem) => {
    cursor = item.cursor ?? cursor;
    const previous = activity;
    if (item.event?.runId === id) activity = applyAgentEvent(activity, item.event);
    if (("open" in item && item.open) || activity.history !== previous.history) emit(true);
  };
  const read = async () => {
    try {
      for await (const item of api.events(id, cursor, controller.signal)) {
        if (controller.signal.aborted) return;
        accept(item);
        if (terminalAgent(activity.status)) return;
      }
      await reconcile();
    } catch { emit(false); }
    if (!controller.signal.aborted && !terminalAgent(activity.status)) timer = setTimeout(() => void read(), 3000);
  };
  const reconcile = async () => {
    emit(false);
    const snapshot = await api.run(id);
    if (controller.signal.aborted) return;
    activity = { ...activity, status: snapshot.status };
    emit(false);
  };
  void read();
  return () => { controller.abort(); clearTimeout(timer); };
}

/** One-shot replay of durable child events for already-settled runs (e.g. after reload); never polls or retries. */
export function replayAgentActivity(api: Pick<AgentWatchClient, "events">, id: string, publish: (value: AgentObservation) => void): () => void {
  const controller = new AbortController();
  let activity = emptyActivity();
  const readOnce = async () => {
    try {
      for await (const item of api.events(id, undefined, controller.signal)) {
        if (controller.signal.aborted) return;
        if (item.event?.runId === id) activity = applyAgentEvent(activity, item.event);
        if (terminalAgent(activity.status)) { controller.abort(); publish({ activity, connected: false }); return; }
      }
      if (!controller.signal.aborted && activity.history.length > 0) publish({ activity, connected: false });
    } catch { /* historical replay is best-effort; settled status remains visible */ }
  };
  void readOnce();
  return () => { controller.abort(); };
}
