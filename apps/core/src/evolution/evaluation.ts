import { randomUUID, createHash } from "node:crypto";
import { z } from "zod";
import { executeProgram } from "../tools/os/shell.js";
import { cleanupContainer } from "../sandbox/docker-cleanup.js";
import type { AppConfig } from "../config/env.js";
import { snapshotHarness } from "./harness.js";
import { LOCAL_EVALUATOR_DIGEST, localWorktreeEvaluator } from "./local-evaluator.js";
export const evaluationReport = z.object({ passed: z.boolean(), checks: z.array(z.object({ name: z.string().min(1).max(160), passed: z.boolean() }).strict()).min(1).max(40),
  metrics: z.record(z.string().max(80), z.number().finite()).optional() }).strict();
export interface Evaluation { passed: boolean; harnessDigest: string; image: string; report: z.infer<typeof evaluationReport>; durationMs: number; criteriaDigest?: string }
export interface EvaluationCriteria { goal: string; acceptance: readonly string[] }
export type Evaluate = (root: string, signal?: AbortSignal, criteria?: EvaluationCriteria) => Promise<Evaluation>;
/** Operator-pinned harness lives outside candidate files and runs in a bounded, offline container. */
export function evaluator(config: AppConfig): Evaluate {
  return async (root, signal, criteria) => {
    const harness = await snapshotHarness(config, root);
    try { return await runEvaluation(config, root, harness, criteria, signal); } finally { await harness.close(); }
  };
}

/** Picks Docker harness evaluation when configured/required, falling back to local worktree verification on non-Docker hosts. */
export function selectEvolutionEvaluator(config: AppConfig, dockerRunning: boolean): { readonly evaluate: Evaluate; readonly harnessDigest: string } {
  if (config.evolution.harness && config.evolution.digest && (dockerRunning || config.requireDocker)) {
    return { evaluate: evaluator(config), harnessDigest: config.evolution.digest };
  }
  if (!config.requireDocker && !dockerRunning && !config.evolution.harness) {
    return { evaluate: localWorktreeEvaluator(config.workspaceRoot), harnessDigest: LOCAL_EVALUATOR_DIGEST };
  }
  return { evaluate: evaluator(config), harnessDigest: config.evolution.digest ?? "unconfigured" };
}
async function runEvaluation(config: AppConfig, root: string, harness: { file: string; digest: string }, criteria: EvaluationCriteria | undefined, signal?: AbortSignal): Promise<Evaluation> {
    const inspected = await executeProgram("docker", ["image", "inspect", config.evolution.image, "--format", "{{.Id}}"], { timeoutMs: 10000, maxBufferBytes: 1024, signal });
    const image = inspected.stdout.trim(); if (inspected.exitCode !== 0 || !/^sha256:[a-f0-9]{64}$/.test(image)) throw new Error("Evolution evaluation requires the configured local Docker image");
    const name = "viper-evolution-" + randomUUID();
    const criteriaJson = JSON.stringify(criteria ?? {}), criteriaDigest = createHash("sha256").update(criteriaJson).digest("hex");
    const args = ["run", "--rm", "--pull=never", "--name", name, "--network=none", "--memory=2048m", "--cpus=2", "--pids-limit=128", "--cap-drop=ALL",
      "--security-opt=no-new-privileges", "--read-only", "--tmpfs", "/tmp:rw,nosuid,nodev,size=256m", "-v", root.replace(/\\/g, "/") + ":/workspace",
      "-v", harness.file.replace(/\\/g, "/") + ":/viper-evaluator.mjs:ro", "-w", "/workspace", "-e", "VIPER_CANDIDATE_ROOT=/workspace",
      "-e", "VIPER_EVOLUTION_CRITERIA_JSON=" + criteriaJson, image, "node", "/viper-evaluator.mjs"];
    try {
      const result = await executeProgram("docker", args, { timeoutMs: 600000, maxBufferBytes: 32768, signal });
      if (result.exitCode !== 0 || result.truncated || result.cancelled || result.timedOut) throw new Error("Evolution evaluation did not complete successfully; do not approve this candidate");
      const report = evaluationReport.parse(JSON.parse(result.stdout.trim()));
      return { passed: report.passed && report.checks.every(check => check.passed), harnessDigest: harness.digest, image, report, criteriaDigest, durationMs: result.durationMs };
    } finally { if (!await cleanupContainer(name, executeProgram)) throw new Error("Evolution evaluation container cleanup unconfirmed"); }
}
