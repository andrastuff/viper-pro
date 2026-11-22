import { z } from "zod";
const principal = z.object({ actorId: z.string().min(1).max(256), tenantId: z.string().min(1).max(256).optional() }).strict();
const identity = principal.extend({ tokenSha256: z.string().regex(/^[a-f0-9]{64}$/), role: z.enum(["user", "operator"]).default("user") });
export function parseAccessConfig(env: Readonly<Record<string, string | undefined>>) {
  const mode = env.VIPER_PRO_ACCESS_MODE?.trim() || "local";
  if (mode !== "local" && mode !== "multiuser") throw new Error("Invalid VIPER_PRO_ACCESS_MODE");
  const identities = z.array(identity).max(1000).parse(parse(env.VIPER_PRO_IDENTITIES_JSON));
  if (new Set(identities.map(row => row.tokenSha256)).size !== identities.length) throw new Error("Duplicate identity token hash");
  const operators = z.array(principal).max(100).parse(parse(env.VIPER_PRO_OPERATOR_SCOPES_JSON));
  return { mode, identities, operators: [...operators, ...identities.filter(row => row.role === "operator")],
    maxWorkspaces: positive(env.VIPER_PRO_MAX_ACTIVE_WORKSPACES, 64), maxJobs: positive(env.VIPER_PRO_MAX_TOTAL_JOBS, 8),
    maxKernels: positive(env.VIPER_PRO_MAX_TOTAL_KERNELS, 8), dataRoot: env.VIPER_PRO_DATA_ROOT?.trim() || undefined };
}
function parse(value?: string) { try { return value?.trim() ? JSON.parse(value) as unknown : []; } catch { throw new Error("Invalid Pro access configuration JSON"); } }
function positive(value: string | undefined, fallback: number) {
  const n = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(n) || n < 1 || n > 1000) throw new Error("Invalid workspace capacity"); return n;
}
export type AccessConfig = ReturnType<typeof parseAccessConfig>;
