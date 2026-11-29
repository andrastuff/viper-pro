import type { TrustedScope } from "viper-engine";
import { OS_REGISTRY, dispatchOsTool } from "../tools/os/index.js";
import type { RpcToolHandler } from "../python/rpc-bridge.js";
import { sharedPlanLock } from "../runtime/plan-lock.js";

type DispatchOptions = NonNullable<Parameters<typeof dispatchOsTool>[2]>;

/** The OS tools callable from code mode: the ones `allowed` lets through, each honouring the Plan Mode lock. */
export function osCodeModeHandlers(dispatchOpts: DispatchOptions, scope: TrustedScope | undefined, allowed: (name: string) => boolean): Record<string, RpcToolHandler> {
  const handlers: Record<string, RpcToolHandler> = {};
  const sessionKey = String(scope?.actorId ?? "default");
  for (const entry of OS_REGISTRY) {
    if (!allowed(entry.name)) continue;
    handlers[entry.name] = async (args) => {
      const check = sharedPlanLock.checkTool(sessionKey, entry.name);
      if (!check.allowed) throw new Error(check.message ?? "Plan Mode is locked");
      return dispatchOsTool(entry.name, args, dispatchOpts);
    };
  }
  return handlers;
}
