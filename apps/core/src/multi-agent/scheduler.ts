import type { PersistentAgentStore } from "./store.js";

export function agentScheduler(store: Pick<PersistentAgentStore, "enqueueNext" | "reconcilePending">, reportError: (error: unknown) => void) {
  let active: Promise<void> | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let stopped = false;
  function tick() {
    if (stopped || active) return;
    active = (async () => {
      await store.reconcilePending();
      for (let count = 0; count < 4 && !stopped; count += 1) {
        if (!await store.enqueueNext()) break;
      }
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
