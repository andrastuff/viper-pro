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

export interface StatusContext { readonly workspaceRoot?: string | undefined; readonly claims?: WorkClaims | undefined }

export function registerStatusTool(server: McpServer, isolation: WorkspaceIsolation, operator: boolean, fingerprint?: FingerprintRecord, context: StatusContext = {}) {
  server.registerTool("viper_status", {
    description: "Explain this session's role, sandbox mode/engine (Docker running or not) and which host tools are enabled or disabled, with the reason and how an admin enables them. Call it when a tool seems missing or execution is refused, instead of guessing, and at the start of a resumed task. `fingerprint`/`changedSince` say which startup config changed since the previous start. `repository` shows recent commits (possibly by other agents), uncommitted changes, top-level layout and active work claims, so you notice moved files before acting on stale assumptions. `build` says whether the running core matches src (stale or orphan dist = changes not active / unknown code running). Read-only; policy changes are admin config, never agent actions.",
    inputSchema: z.object({}).strict(), annotations: { readOnlyHint: true },
  }, async () => {
    const repository = context.workspaceRoot ? await repoAwareness(context.workspaceRoot, context.claims) : null;
    const build = operator ? await buildAwareness() : undefined; // host layout is owner-only information
    return { structuredContent: { ...capabilityReport(isolation, operator), ...fingerprintReport(fingerprint), repository, ...(build ? { build } : {}) },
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
