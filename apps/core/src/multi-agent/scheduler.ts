import type { PersistentAgentStore } from "./store.js";

export interface PeriodicScheduleRunner {
  enqueueDue(): Promise<unknown>;
  deliverCompleted(): Promise<unknown>;
}

export function agentScheduler(
  store: Pick<PersistentAgentStore, "enqueueNext" | "reconcilePending">,
  reportError: (error: unknown) => void,
  periodic?: PeriodicScheduleRunner,
) {
  let active: Promise<void> | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let stopped = false;
  let tickCount = 0;
  function tick() {
    if (stopped || active) return;
    tickCount += 1;
    const runPeriodic = periodic !== undefined && tickCount % 5 === 1;
    active = (async () => {
      if (runPeriodic) await periodic.enqueueDue();
      await store.reconcilePending();
      for (let count = 0; count < 4 && !stopped; count += 1) {
        if (!await store.enqueueNext()) break;
      }
      if (runPeriodic) await periodic.deliverCompleted();
    })().catch(reportError).finally(() => { active = undefined; });
  }
  return {
    start() {
      if (timer || stopped) return;
      timer = setInterval(tick, 1000);
      timer.unref();
      tick();
    },
    tick,
    async stop() { stopped = true; clearInterval(timer); await active; },
  };
}
