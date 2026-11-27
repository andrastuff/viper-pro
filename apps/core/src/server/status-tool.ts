import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { OS_REGISTRY } from "../tools/os/registry/index.js";
import { NATIVE_EXECUTION_TOOLS } from "../sandbox/policy.js";
import { permittedOsTool } from "../workspace/access.js";
import type { WorkspaceIsolation } from "../sandbox/isolation.js";
import type { FingerprintRecord } from "../runtime/fingerprint.js";
import type { WorkClaims } from "../coordination/claims.js";
import { repoAwareness } from "./repo-awareness.js";
import { buildAwareness } from "./build-awareness.js";
import { detectOs } from "../tools/os/detector.js";
import { sharedDirtyTracker } from "../tools/os/dirty-files.js";
import { parseAppConfig } from "../config/env.js";

const OPERATOR_FIX = "Super-user access is granted by an admin (local single-user mode grants it to the machine's user). Ask the user to request it; never change policy yourself.";

/** Why each host tool is or is not available here; nothing is hidden without a reason and a way to enable it. */
export function capabilityReport(isolation: WorkspaceIsolation, operator: boolean) {
  const disabled: { name: string; reason: string; enable: string }[] = [];
  const enabled: string[] = [];
  for (const tool of OS_REGISTRY) {
    if (!permittedOsTool(tool.name, operator)) {
      disabled.push({ name: tool.name, reason: "Operator role required (host-wide access).", enable: OPERATOR_FIX });
    } else if (isolation.requireDocker && NATIVE_EXECUTION_TOOLS.has(tool.name)) {
      disabled.push({ name: tool.name, reason: "Native host execution is refused in this workspace (containers required).",
        enable: isolation.fix ?? "Containers are mandatory by operator policy." });
    } else enabled.push(tool.name);
  }
  const role = publicRole(isolation.role);
  return { role, sandbox: { ...isolation, role }, tools: { enabled, disabled } };
}

/** Product naming: the super user is the "owner" (internally the operator principal). */
export function publicRole(role: string): "owner" | "user" { return role === "operator" ? "owner" : "user"; }

/** The model new runs of the caller's account use (provider/model/effort), plus how Claude is authenticated. */
export interface ActiveModelInfo {
  readonly provider: string;
  readonly model: string;
  readonly effort?: string | undefined;
  /** Only for anthropic: "claude_pro" (subscription OAuth via the local bridge), "api_key" (.env) or "none". */
  readonly authSource?: string | undefined;
}

export interface StatusContext {
  readonly workspaceRoot?: string | undefined;
  readonly claims?: WorkClaims | undefined;
  readonly model?: (() => Promise<ActiveModelInfo | undefined>) | undefined;
}

const MODEL_NOTE = "Model selected for new runs of this account. The engine pins it when a run is queued, so a run that already "
  + "started keeps its model; sub-agents can use another model through tier routing (their reports name it).";

/**
 * Which model is in use, so an agent can answer "which model are you?" from evidence instead of guessing. A model that
 * cannot be determined is reported as unknown with the reason; it is never filled in.
 */
export async function modelReport(resolve?: () => Promise<ActiveModelInfo | undefined>) {
  if (!resolve) return { model: { known: false as const, reason: "Model selection is not available in this context." } };
  try {
    const info = await resolve();
    if (!info?.provider || !info.model) return { model: { known: false as const, reason: "No model is selected for this account." } };
    return { model: { known: true as const, ...info, note: MODEL_NOTE } };
  } catch (error) {
    return { model: { known: false as const, reason: `Could not read the model selection: ${error instanceof Error ? error.message : String(error)}` } };
  }
}

export function registerStatusTool(server: McpServer, isolation: WorkspaceIsolation, operator: boolean, fingerprint?: FingerprintRecord, context: StatusContext = {}) {
  server.registerTool("viper_status", {
    description: "Explain this session's role, sandbox mode/engine (Docker running or not) and which host tools are enabled or disabled, with the reason and how an admin enables them. Call it when a tool seems missing or execution is refused, instead of guessing, and at the start of a resumed task. `fingerprint`/`changedSince` say which startup config changed since the previous start. `repository` shows recent commits (possibly by other agents), uncommitted changes, top-level layout and active work claims, so you notice moved files before acting on stale assumptions. `build` says whether the running core matches src (stale or orphan dist = changes not active / unknown code running). `model` is the provider/model new runs of this account use (and how Claude is authenticated); answer questions about which model is active from it, not from memory. Read-only; policy changes are admin config, never agent actions.",
    inputSchema: z.object({}).strict(), annotations: { readOnlyHint: true },
  }, async () => {
    const repository = context.workspaceRoot ? await repoAwareness(context.workspaceRoot, context.claims) : null;
    const build = operator ? await buildAwareness() : undefined; // host layout is owner-only information
    const model = await modelReport(context.model);
    const osInfo = await detectOs().catch(() => undefined);
    const discovery = parseAppConfig(process.env).toolDiscovery;
    const shell = osInfo ? { platform: osInfo.platform, defaultShell: osInfo.defaultShell, availableShells: osInfo.availableShells } : undefined;
    const toolDiscovery = { mode: discovery.mode, pinnedCount: discovery.pinned.length, activeMaxTokens: discovery.activeMaxTokens };
    const dirtyFiles = sharedDirtyTracker.listDirty(context.workspaceRoot);
    return { structuredContent: { ...capabilityReport(isolation, operator), ...model, ...fingerprintReport(fingerprint), repository,
      ...(shell ? { shell } : {}), toolDiscovery, ...(dirtyFiles.length ? { dirtyFiles } : {}), ...(build ? { build } : {}) },
      content: [{ type: "text" as const, text: "Viper status attached." }] };
  });
}

/** PLAN 12.3: the agent sees what changed since the previous start instead of guessing why behavior changed. */
export function fingerprintReport(record?: FingerprintRecord) {
  if (!record) return { fingerprint: null, changedSince: null };
  const changed = record.changedSince;
  return { fingerprint: { hash: record.current.hash, since: record.current.at, ...record.current.parts },
    changedSince: changed ? { at: record.current.at, changed: changed.changed, previousHash: changed.previous.hash,
      previous: Object.fromEntries(changed.changed.map(key => [key, changed.previous.parts[key] ?? null])) } : null };
}
