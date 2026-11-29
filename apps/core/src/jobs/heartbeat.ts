import { runNoAgentCheck, type NoAgentCheckResult, type TriggerCondition } from "../jobs/no-agent.js";

export interface HeartbeatProbe {
  readonly id: string;
  readonly binary: string;
  readonly args?: readonly string[] | undefined;
  readonly cwd?: string | undefined;
  readonly triggerWhen?: TriggerCondition | undefined;
  readonly cooldownMs?: number | undefined;
}

export interface HeartbeatReport {
  readonly id: string;
  readonly triggered: boolean;
  readonly wokeAgent: boolean;
  readonly skippedCooldown: boolean;
  readonly check: NoAgentCheckResult;
}

/**
 * Proactive Heartbeat Runner: runs 0-token binary/script probes periodically and invokes
 * the LLM callback ONLY when an anomaly triggers outside the per-probe cooldown window.
 */
export class HeartbeatRunner {
  private readonly lastWakeAt = new Map<string, number>();

  constructor(
    private readonly onAnomaly: (probe: HeartbeatProbe, result: NoAgentCheckResult) => Promise<void> | void,
    private readonly now: () => number = () => Date.now(),
  ) {}

  async runProbe(probe: HeartbeatProbe): Promise<HeartbeatReport> {
    const check = await runNoAgentCheck({
      binary: probe.binary,
      args: probe.args ?? [],
      ...(probe.cwd ? { cwd: probe.cwd } : {}),
      triggerWhen: probe.triggerWhen ?? "non_empty_stdout",
    });

    if (!check.triggered) {
      return { id: probe.id, triggered: false, wokeAgent: false, skippedCooldown: false, check };
    }

    const cooldown = probe.cooldownMs ?? 300_000;
    const prev = this.lastWakeAt.get(probe.id) ?? 0;
    const current = this.now();
    if (prev > 0 && current - prev < cooldown) {
      return { id: probe.id, triggered: true, wokeAgent: false, skippedCooldown: true, check };
    }

    this.lastWakeAt.set(probe.id, current);
    await this.onAnomaly(probe, check);
    return { id: probe.id, triggered: true, wokeAgent: true, skippedCooldown: false, check };
  }
}
