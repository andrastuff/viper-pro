import { createHash, timingSafeEqual } from "node:crypto";
import { parseId } from "viper-engine";
import type { AuthenticatedIdentity } from "viper-engine";
import type { AccessConfig } from "../config/access.js";
import type { AuthStore } from "../auth/store.js";
import { createProAuthenticator } from "./identity.js";
export type Authenticate = (token: string) => Promise<AuthenticatedIdentity | undefined>;

/**
 * Who a bearer token belongs to (PLAN-AUTH-ONBOARDING P1), in order:
 * 1. an injected authenticator (tests, embedding hosts);
 * 2. accounts: browser sessions (vps_) and API tokens (vpt_) from viper_pro.credentials;
 * 3. identities from VIPER_PRO_IDENTITIES_JSON (token hashes in .env, multiuser legacy);
 * 4. interim, local mode only and only until the owner account exists: any token maps to a local actor, so existing
 *    scripts and agents keep working until onboarding. After onboarding these tokens are refused.
 */
export function authentication(access: AccessConfig, external?: Authenticate, accounts?: AuthStore, allowLegacyLocal = true) {
  if (access.mode === "multiuser" && !external && !access.identities.length && !accounts) throw new Error("Multi-user mode requires verified authentication: inject authenticate, configure VIPER_PRO_IDENTITIES_JSON or use accounts");
  const local = createProAuthenticator({ appId: "viper-pro" });
  const verified = external !== undefined || access.identities.length > 0;
  const legacyLocal = allowLegacyLocal && access.mode === "local";
  const authenticate: Authenticate = async token => {
    if (external) return validate(await external(token));
    if (accounts && /^vp[st]_/.test(token)) {
      const account = await accounts.identify(token);
      // Onboarding not finished: the session only works on /api/pro/onboarding/* (they check it themselves), never on
      // the chat API. "Chat only after onboarding" is enforced here, not only by the UI.
      return account?.onboarded ? validate({ actorId: parseId("actor", account.actorId), appId: parseId("app", "viper-pro") }) : undefined;
    }
    if (access.identities.length) return identityFor(access, token);
    if (legacyLocal && !(accounts && await accounts.owner())) return local(token);
    return undefined;
  };
  return { authenticate, verified };
}

function identityFor(access: AccessConfig, token: string) {
  const digest = createHash("sha256").update(token).digest();
  const identity = access.identities.find(row => timingSafeEqual(digest, Buffer.from(row.tokenSha256, "hex")));
  return identity ? validate({ actorId: parseId("actor", identity.actorId), appId: parseId("app", "viper-pro"),
    ...(identity.tenantId ? { tenantId: parseId("tenant", identity.tenantId) } : {}) }) : undefined;
}

function validate(value: AuthenticatedIdentity | undefined) {
  if (!value || value.appId !== "viper-pro") return undefined;
  return { actorId: parseId("actor", value.actorId), appId: parseId("app", value.appId),
    ...(value.tenantId ? { tenantId: parseId("tenant", value.tenantId) } : {}) };
}
