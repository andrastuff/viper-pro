import { createHash, timingSafeEqual } from "node:crypto";
import { parseId } from "viper-engine";
import type { AuthenticatedIdentity } from "viper-engine";
import type { AccessConfig } from "../config/access.js";
import { createProAuthenticator } from "./identity.js";
export type Authenticate = (token: string) => Promise<AuthenticatedIdentity | undefined>;
export function authentication(access: AccessConfig, external?: Authenticate) {
  if (access.mode === "multiuser" && !external && !access.identities.length) throw new Error("Multi-user mode requires verified authentication: inject authenticate or configure VIPER_PRO_IDENTITIES_JSON with token hashes");
  const local = createProAuthenticator({ appId: "viper-pro" });
  const verified = external !== undefined || access.identities.length > 0;
  const authenticate: Authenticate = async token => {
    if (external) return validate(await external(token));
    if (!access.identities.length) return local(token);
    const digest = createHash("sha256").update(token).digest();
    const identity = access.identities.find(row => timingSafeEqual(digest, Buffer.from(row.tokenSha256, "hex")));
    return identity ? validate({ actorId: parseId("actor", identity.actorId), appId: parseId("app", "viper-pro"),
      ...(identity.tenantId ? { tenantId: parseId("tenant", identity.tenantId) } : {}) }) : undefined;
  };
  return { authenticate, verified };
}
function validate(value: AuthenticatedIdentity | undefined) {
  if (!value || value.appId !== "viper-pro") return undefined;
  return { actorId: parseId("actor", value.actorId), appId: parseId("app", value.appId),
    ...(value.tenantId ? { tenantId: parseId("tenant", value.tenantId) } : {}) };
}
