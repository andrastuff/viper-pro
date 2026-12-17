import path from "node:path";
import { parseAccessConfig } from "./access.js";
import { parseSandboxMode } from "./sandbox.js";
import { withCorePinned } from "./core-tools.js";
import { parseEvolutionConfig } from "./evolution.js";
import { parsePythonConfig } from "./python.js";
import { detectContainer } from "./container.js";
import { PYTHON_TIMEOUT_DEFAULT_MS, REQUEST_TIMEOUT_MARGIN_MS, TOOL_TIMEOUT_MAX_MS, MCP_TRANSPORT_CEILING_MS } from "./limits.js";
import { parseProModelConfig } from "../models/binding.js";
import { AUTO_RUN_TOKEN_CEILING, parseBudgetProfiles, parseToolDiscoveryConfig } from "viper-engine";
import { parseProDatabaseConfig } from "./database.js";
import { appRoot } from "./app-root.js";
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
const PRO_BUDGET_DEFAULTS = {
    VIPER_RUN_HARD_MAX_TOTAL_TOKENS: String(AUTO_RUN_TOKEN_CEILING),
    VIPER_RUN_HIGH_MAX_TOTAL_TOKENS: String(AUTO_RUN_TOKEN_CEILING),
    VIPER_RUN_HIGH_MAX_OUTPUT_TOKENS: "16384",
    VIPER_RUN_HIGH_MAX_MODEL_CALLS: "1000",
    VIPER_RUN_HIGH_MAX_STEPS: "300",
    VIPER_RUN_HIGH_MAX_TOOL_CALLS: "2000",
    VIPER_RUN_HIGH_MAX_DURATION_MS: "86400000",
    VIPER_RUN_MEDIUM_MAX_TOTAL_TOKENS: String(AUTO_RUN_TOKEN_CEILING),
    VIPER_RUN_MEDIUM_MAX_OUTPUT_TOKENS: "8192",
    VIPER_RUN_MEDIUM_MAX_MODEL_CALLS: "500",
    VIPER_RUN_MEDIUM_MAX_STEPS: "150",
    VIPER_RUN_MEDIUM_MAX_TOOL_CALLS: "1000",
    VIPER_RUN_MEDIUM_MAX_DURATION_MS: "86400000",
    VIPER_RUN_LOW_MAX_TOTAL_TOKENS: String(AUTO_RUN_TOKEN_CEILING),
    VIPER_RUN_LOW_MAX_OUTPUT_TOKENS: "4096",
    VIPER_RUN_LOW_MAX_MODEL_CALLS: "200",
    VIPER_RUN_LOW_MAX_STEPS: "70",
    VIPER_RUN_LOW_MAX_TOOL_CALLS: "500",
    VIPER_RUN_LOW_MAX_DURATION_MS: "86400000",
};

/** Explicit Pro configuration; no sibling host env or duplicated model/database parsers. */
export function parseAppConfig(env: Environment = process.env) {
  const budgets = Object.fromEntries(Object.entries(PRO_BUDGET_DEFAULTS).map(([key, value]) => [key, env[key]?.trim() || value]));
  const access = parseAccessConfig(env);
  const sandboxMode = parseSandboxMode(env, access.mode);
  const container = detectContainer(env, access.mode);
  // Tier 1: the Viper container is the isolation, so docker-required is satisfied without nested Docker.
  const dockerRequired = sandboxMode === "docker-required" && !container.isolates;
  const python = parsePythonConfig(env, dockerRequired);
  return Object.freeze({
    appId: "viper-pro",
    access,
    sandboxMode,
    container,
    evolution: parseEvolutionConfig(env),
    listen: { host: env.VIPER_PRO_LISTEN_HOST?.trim() || "0.0.0.0", port: integer(env, "VIPER_PRO_PORT", 4400, 1, 65535) },
    mcpPort: integer(env, "VIPER_PRO_MCP_PORT", 4401, 0, 65535),
    database: parseProDatabaseConfig(env), model: modelConfigOrMissingKey(env), cursorSecret: cursorSecret(env),
    safeMode: flag(env, "VIPER_SAFE_MODE", true), userMemory: flag(env, "VIPER_USER_MEMORY_ENABLED", true),
    proceduresEnabled: flag(env, "VIPER_PROCEDURES_ENABLED", true), autoMigrate: flag(env, "VIPER_AUTO_MIGRATE", true),
    /** Owner-scoped conversation_search/recent/read tools over the user's own chats (PLAN-CONVERSATION-SEARCH). */
    conversationHistory: flag(env, "VIPER_CONVERSATION_HISTORY_ENABLED", true),
    /** Global: containers mandatory everywhere (VIPER_SANDBOX_MODE=docker-required). Workspaces refine this per role. */
    requireDocker: dockerRequired,
    workspacePython: python,
    autonomyLevel: parseAutonomyLevel(env),
    maxChatBubbles: integer(env, "VIPER_MAX_CHAT_BUBBLES", 25, 5, 500),
    limits: runLimits(env),
    toolDiscovery: lazyToolDiscovery(env), budgetProfiles: parseBudgetProfiles({ ...env, ...budgets }),
    workspaceRoot: appRoot(env),
    skillsDir: path.resolve(env.VIPER_SKILLS_DIR?.trim() || "skills"), python: optional(env.VIPER_PYTHON_EXECUTABLE),
    skillEnvAllowlist: (env.VIPER_SKILL_ENV_ALLOWLIST ?? "").split(",").map(value => value.trim()).filter(Boolean),
    approvalTtlMs: integer(env, "VIPER_APPROVAL_TTL_MS", 300000, 10000, 3600000),
    /** Lifetime of signed artifact download links; downloads still require login + workspace membership. */
    fileLinkTtlMs: integer(env, "VIPER_FILE_LINK_TTL_HOURS", 168, 1, 8760) * 3600_000,
    singletonWaitMs: integer(env, "VIPER_PRO_SINGLETON_WAIT_MS", 10000, 0, 120000),
    // Never shorter than the longest tool timeout + margin, or the engine aborts tools mid-flight — but never
    // above the undici body/headers ceiling either: a larger value is unreachable and only hides where the cut happens.
    requestTimeoutMs: Math.min(MCP_TRANSPORT_CEILING_MS, Math.max(integer(env, "VIPER_MCP_REQUEST_TIMEOUT_MS",
      Math.min(PYTHON_TIMEOUT_DEFAULT_MS, MCP_TRANSPORT_CEILING_MS - REQUEST_TIMEOUT_MARGIN_MS), 1000,
      TOOL_TIMEOUT_MAX_MS + REQUEST_TIMEOUT_MARGIN_MS), python.timeoutMs + REQUEST_TIMEOUT_MARGIN_MS)),
  });
}
export type AppConfig = ReturnType<typeof parseAppConfig>;
function optional(value: string | undefined) { return value?.trim() || undefined; }
function lazyToolDiscovery(env: Environment) {
  const discoveryEnv = env.VIPER_TOOL_DISCOVERY_MODE?.trim() ? env : { ...env, VIPER_TOOL_DISCOVERY_MODE: "on" };
  return withCorePinned({ ...parseToolDiscoveryConfig(discoveryEnv), batchSearch: true }, env);
}
function runLimits(env: Environment) {
  return {
    maxSteps: integer(env, "VIPER_RUN_MAX_STEPS", 300, 1, 100000),
    maxToolCalls: integer(env, "VIPER_RUN_MAX_TOOL_CALLS", 4000, 1, 100000),
    maxRepeatedToolCalls: integer(env, "VIPER_RUN_MAX_REPEATED_TOOL_CALLS", 500, 1, 10000),
    maxDurationMs: integer(env, "VIPER_RUN_MAX_DURATION_MS", 86400000, 1000, 86400000),
    maxModelOutputBytes: integer(env, "VIPER_RUN_MAX_MODEL_OUTPUT_BYTES", 104857600, 1024, 1048576000),
    maxToolOutputBytes: integer(env, "VIPER_RUN_MAX_TOOL_OUTPUT_BYTES", 524288000, 1024, 1048576000),
    maxTotalOutputBytes: integer(env, "VIPER_RUN_MAX_TOTAL_OUTPUT_BYTES", 1048576000, 1024, 2147483647),
    maxCorrections: integer(env, "VIPER_RUN_MAX_CORRECTIONS", 50, 1, 1000),
  };
}

/**
 * Model settings for the start-up binding. A missing provider API key is not fatal: the key can be entered in the
 * setup wizard (PLAN-AUTH-ONBOARDING) or added to .env later; until then model calls fail with "not configured".
 */
function modelConfigOrMissingKey(env: Environment) {
  const keyName = PROVIDERS[providerFrom(env)].keyEnv;
  return parseProModelConfig(keyName && !env[keyName]?.trim() ? { ...env, [keyName]: MODEL_KEY_NOT_CONFIGURED } : env);
}
export const MODEL_KEY_NOT_CONFIGURED = "not-configured";
import { providerFrom, PROVIDERS } from "../models/providers.js";
