import { runThreePhaseDreaming } from "../dreaming/consolidation.js";
import type { createProDreaming } from "../dreaming/runtime.js";
import { createScheduleDelivery, type FollowupStore } from "../followups/store.js";
import type { AuthStore } from "../auth/store.js";
import { HeartbeatRunner } from "../jobs/heartbeat.js";
import { readRecentLedger } from "../learning/ledger.js";
import { synthesizeSkillsFromDb } from "../learning/synthesizer.js";
import type { prepareAccounts } from "../auth/bootstrap.js";
import { startFolderWatcher } from "../watcher/start-watcher.js";
import type { openProDatabase } from "./database.js";

/** Starts the periodic background work: follow-ups, dreaming, the health heartbeat, the opt-in folder watcher and skill synthesis. */
export function startBackground(
  followups: FollowupStore,
  dreaming: ReturnType<typeof createProDreaming>,
  accounts: AuthStore,
  { telegram, email }: Awaited<ReturnType<typeof prepareAccounts>>,
  synthesizer?: { readonly pool: Awaited<ReturnType<typeof openProDatabase>>; readonly skillsDir: string },
) {
  followups.start(undefined, createScheduleDelivery({ accounts, telegram, email }));
  dreaming.start();
  startFolderWatcher();
  const heartbeat = new HeartbeatRunner((probe, res) => {
    console.log(JSON.stringify({ event: "heartbeat_anomaly", id: probe.id, exitCode: res.exitCode, stdout: res.stdout.slice(0, 200) }));
  });
  const hbTimer = setInterval(() => {
    void heartbeat.runProbe({ id: "core-health", binary: process.execPath, args: ["-e", "process.exit(0)"], triggerWhen: "non_zero_exit" }).catch(() => undefined);
  }, 5 * 60_000);
  hbTimer.unref();

  if (synthesizer) {
    const dreamTimer = setInterval(() => {
      void (async () => {
        const rows = await readRecentLedger(synthesizer.pool, 7).catch(() => []);
        if (rows.length > 0) {
          const candidates = rows.slice(0, 50).map((r, i) => ({
            id: `dream-${i}`,
            title: `${r.tool} ${r.status}`,
            body: `Tool ${r.tool} executed with status ${r.status}`,
            frequency: 1,
            recallCount: r.status === "succeeded" ? 1 : 0,
            multiContextCount: 1,
          }));
          runThreePhaseDreaming(candidates);
        }
      })();
    }, 6 * 60 * 60_000);
    dreamTimer.unref();
  }
  void telegram.supervisor.startAll().catch(error => console.log(JSON.stringify({ event: "telegram_start_failed", error: String(error).slice(0, 200) })));
  if (synthesizer) {
    const db = { query: (sql: string, values?: readonly unknown[]) => synthesizer.pool.query(sql, values ? [...values] : undefined),
      ...("dialect" in synthesizer.pool ? { dialect: synthesizer.pool.dialect } : {}) };
    const runSynth = () => void synthesizeSkillsFromDb(db, synthesizer.skillsDir).catch(() => undefined);
    setTimeout(runSynth, 15_000).unref();
    setInterval(runSynth, 10 * 60_000).unref();
  }
}
