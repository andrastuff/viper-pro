import type { TrustedScope } from "viper-engine";
import type { DreamingSettings } from "./contracts.js";

export interface DreamingAccess {
  readonly scope: TrustedScope;
  readonly operator: boolean;
  readonly canReadWorkspace: boolean;
  readonly workspaceId: string | null;
}

export interface DreamingModelConsent {
  readonly provider: string;
  readonly model: string;
  readonly backgroundAllowed: boolean;
  readonly hardOutputLimit: boolean;
}

/** Call with server-resolved membership and consent at enqueue and execution time. */
export function mayRunDreaming(access: DreamingAccess, settings: DreamingSettings, consent?: DreamingModelConsent) {
  if (!settings.enabled) return false;
  if (settings.mode === "installation_audit") return access.operator;
  if (!access.canReadWorkspace || access.workspaceId === null || !consent?.backgroundAllowed || !consent.hardOutputLimit) return false;
  return settings.model?.provider === consent.provider && settings.model.model === consent.model;
}

export function privateDreamingKey(access: Pick<DreamingAccess, "scope" | "workspaceId">) {
  const { appId, tenantId, actorId } = access.scope;
  return JSON.stringify([appId, tenantId ?? null, actorId, access.workspaceId]);
}

export function dreamingOwnerKey(mode: DreamingSettings["mode"], access: DreamingAccess) {
  return mode === "personal" ? privateDreamingKey(access) : JSON.stringify([mode, access.scope.appId]);
}
