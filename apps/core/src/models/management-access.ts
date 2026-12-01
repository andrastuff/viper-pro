import { scopeFromAuthenticatedIdentity, type AuthenticatedIdentity } from "viper-engine";
import type { AuthStore } from "../auth/store.js";
import type { AccessConfig } from "../config/access.js";
import { operatorFor } from "../workspace/access.js";

/** Global model configuration requires an onboarded owner or an explicitly verified operator. */
export async function canManageGlobalModels(identity: AuthenticatedIdentity, accounts: Pick<AuthStore, "byActorId">,
  verified: boolean, operators: AccessConfig["operators"]) {
  const account = identity.tenantId ? null : await accounts.byActorId(identity.actorId);
  return Boolean(account?.onboarded && account.role === "owner") || (verified && operatorFor(scopeFromAuthenticatedIdentity(identity), operators));
}

export function modelManagerAuthorizer(accounts: Pick<AuthStore, "byActorId">, verified: boolean, operators: AccessConfig["operators"]) {
  return (identity: AuthenticatedIdentity) => canManageGlobalModels(identity, accounts, verified, operators);
}
