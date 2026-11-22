import path from "node:path";
import { parseAccessConfig } from "./access.js";
import { parseSandboxMode } from "./sandbox.js";
import { withCorePinned } from "./core-tools.js";
import { parseEvolutionConfig } from "./evolution.js";
import { parsePythonConfig } from "./python.js";
import { PYTHON_TIMEOUT_DEFAULT_MS, REQUEST_TIMEOUT_MARGIN_MS, TOOL_TIMEOUT_MAX_MS } from "./limits.js";
import { parseProModelConfig } from "../models/binding.js";
import { parseBudgetProfiles, parseDatabaseConfig, parseToolDiscoveryConfig } from "viper-engine";
type Environment = Readonly<Record<string, string | undefined>>;
export function integer(env: Environment, name: string, fallback: number, min = 1, max = 2147483647) {
  const raw = env[name]?.trim() || String(fallback);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) < min || Number(raw) > max) throw new Error(`Invalid ${name}`);
  return Number(raw);
}
function flag(env: Environment, name: string, fallback: boolean) {
  const raw = env[name]?.trim() || String(fallback);
  if (raw !== "true" && raw !== "false") throw new Error(`Invalid ${name}`);
  return raw === "true";
}
export type AutonomyLevel = "conservative" | "balanced" | "aggressive";
function parseAutonomyLevel(env: Environment): AutonomyLevel {
  const raw = env.VIPER_AUTONOMY_LEVEL?.trim().toLowerCase();
  if (!raw) return "balanced";
  if (raw === "conservative" || raw === "aggressive" || raw === "balanced") return raw;
  throw new Error("Invalid VIPER_AUTONOMY_LEVEL");
}
function cursorSecret(env: Environment) {
  const raw = env.VIPER_CURSOR_SECRET ?? "";
  if (!/^(?:[a-fA-F0-9]{2}){32,256}$/.test(raw)) throw new Error("Invalid VIPER_CURSOR_SECRET");
  return Uint8Array.from(Buffer.from(raw, "hex"));
}
/** Explicit Pro configuration; no sibling host env or duplicated model/database parsers. */
export function parseAppConfig(env: Environment = process.env) {
  const proBudgetDefaults = {
    // Token budget is CUMULATIVE per run: every model call re-sends the whole context
    // (~50-100k tokens in agentic work), so 20 calls can already consume 1-2M tokens.
    VIPER_RUN_HARD_MAX_TOTAL_TOKENS: "8000000",
    VIPER_RUN_HIGH_MAX_TOTAL_TOKENS: "8000000",
    VIPER_RUN_HIGH_MAX_OUTPUT_TOKENS: "16384",
    VIPER_RUN_HIGH_MAX_MODEL_CALLS: "150",
    VIPER_RUN_HIGH_MAX_TOOL_CALLS: "400",
    VIPER_RUN_HIGH_MAX_DURATION_MS: "7200000",
    VIPER_RUN_MEDIUM_MAX_TOTAL_TOKENS: "4000000",
    VIPER_RUN_MEDIUM_MAX_OUTPUT_TOKENS: "8192",
    VIPER_RUN_MEDIUM_MAX_MODEL_CALLS: "80",
    VIPER_RUN_MEDIUM_MAX_TOOL_CALLS: "200",
    VIPER_RUN_MEDIUM_MAX_DURATION_MS: "3600000",
    VIPER_RUN_LOW_MAX_TOTAL_TOKENS: "1000000",
    VIPER_RUN_LOW_MAX_OUTPUT_TOKENS: "4096",
    VIPER_RUN_LOW_MAX_MODEL_CALLS: "30",
    VIPER_RUN_LOW_MAX_TOOL_CALLS: "64",
    VIPER_RUN_LOW_MAX_DURATION_MS: "900000",
  };
  const budgets = Object.fromEntries(Object.entries(proBudgetDefaults).map(([key, value]) => [key, env[key]?.trim() || value]));
  const access = parseAccessConfig(env);
  const sandboxMode = parseSandboxMode(env, access.mode);
  const python = parsePythonConfig(env, sandboxMode === "docker-required");
  return Object.freeze({
    appId: "viper-pro",
    access,
    sandboxMode,
    evolution: parseEvolutionConfig(env),
    listen: { host: env.VIPER_PRO_LISTEN_HOST?.trim() || "0.0.0.0", port: integer(env, "VIPER_PRO_PORT", 4400, 1, 65535) },
    mcpPort: integer(env, "VIPER_PRO_MCP_PORT", 4401, 0, 65535),
    database: parseDatabaseConfig(env), model: parseProModelConfig(env), cursorSecret: cursorSecret(env),
    safeMode: flag(env, "VIPER_SAFE_MODE", true), userMemory: flag(env, "VIPER_USER_MEMORY_ENABLED", true),
    proceduresEnabled: flag(env, "VIPER_PROCEDURES_ENABLED", true),
    /** Global: containers mandatory everywhere (VIPER_SANDBOX_MODE=docker-required). Workspaces refine this per role. */
    requireDocker: sandboxMode === "docker-required",
    workspacePython: python,
    autonomyLevel: parseAutonomyLevel(env),
    maxChatBubbles: integer(env, "VIPER_MAX_CHAT_BUBBLES", 25, 5, 500),
    limits: runLimits(env),
    toolDiscovery: withCorePinned(parseToolDiscoveryConfig(env), env), budgetProfiles: parseBudgetProfiles({ ...env, ...budgets }),
    workspaceRoot: path.resolve(env.VIPER_PRO_WORKSPACE_ROOT?.trim() || "."),
    skillsDir: path.resolve(env.VIPER_SKILLS_DIR?.trim() || "skills"), python: optional(env.VIPER_PYTHON_EXECUTABLE),
    skillEnvAllowlist: (env.VIPER_SKILL_ENV_ALLOWLIST ?? "").split(",").map(value => value.trim()).filter(Boolean),
    approvalTtlMs: integer(env, "VIPER_APPROVAL_TTL_MS", 300000, 10000, 3600000),
    singletonWaitMs: integer(env, "VIPER_PRO_SINGLETON_WAIT_MS", 10000, 0, 120000),
    // Never shorter than the longest tool timeout + margin, or the engine aborts tools mid-flight.
    requestTimeoutMs: Math.max(integer(env, "VIPER_MCP_REQUEST_TIMEOUT_MS", PYTHON_TIMEOUT_DEFAULT_MS + REQUEST_TIMEOUT_MARGIN_MS, 1000,
      TOOL_TIMEOUT_MAX_MS + REQUEST_TIMEOUT_MARGIN_MS), python.timeoutMs + REQUEST_TIMEOUT_MARGIN_MS),
  });
}
export type AppConfig = ReturnType<typeof parseAppConfig>;
function optional(value: string | undefined) { return value?.trim() || undefined; }
function runLimits(env: Environment) {
  return { maxSteps: integer(env, "VIPER_RUN_MAX_STEPS", 256, 1, 10000),
    maxToolCalls: integer(env, "VIPER_RUN_MAX_TOOL_CALLS", 400, 1, 10000),
    maxRepeatedToolCalls: integer(env, "VIPER_RUN_MAX_REPEATED_TOOL_CALLS", 100, 1, 1000),
    maxDurationMs: integer(env, "VIPER_RUN_MAX_DURATION_MS", 7200000, 1000, 86400000),
    maxModelOutputBytes: integer(env, "VIPER_RUN_MAX_MODEL_OUTPUT_BYTES", 10485760, 1024, 104857600),
    maxToolOutputBytes: integer(env, "VIPER_RUN_MAX_TOOL_OUTPUT_BYTES", 52428800, 1024, 524288000),
    maxTotalOutputBytes: integer(env, "VIPER_RUN_MAX_TOTAL_OUTPUT_BYTES", 104857600, 1024, 1048576000),
    maxCorrections: integer(env, "VIPER_RUN_MAX_CORRECTIONS", 10, 1, 100) };
}
