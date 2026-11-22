import { createHash } from "node:crypto";
export interface ConnectionScope { readonly actorId: string; readonly appId: string; readonly tenantId?: string }
export function osServerId(scope: Pick<ConnectionScope, "appId" | "tenantId">) {
  if (!scope.tenantId) return "server-os";
  return `server-os-${hash([scope.appId, scope.tenantId])}`;
}
export function osConnectionId(scope: ConnectionScope) {
  if (!scope.tenantId && scope.actorId.length < 200) return `conn-os-${scope.actorId}`;
  return `conn-os-${hash([scope.appId, scope.tenantId ?? "", scope.actorId])}`;
}
function hash(values: readonly string[]) { return createHash("sha256").update(JSON.stringify(values)).digest("hex"); }
