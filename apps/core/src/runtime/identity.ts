import type { AuthenticatedIdentity } from "viper-engine";
import { parseId } from "viper-engine";

export interface ProIdentityConfig {
  readonly appId: string;
}

/**
 * Authentication resolver for Viper Pro:
 * Maps incoming Bearer token to actor and app scope.
 * Supports:
 * - Local developer mode (any non-empty token or "dev" -> sso-admin / admin)
 * - Multi-tenant token format: "token:<tenant_id>:<user_id>" or Bearer string
 */
export function createProAuthenticator(config: ProIdentityConfig) {
  return async function authenticate(bearerToken: string): Promise<AuthenticatedIdentity | undefined> {
    const trimmed = bearerToken.trim();
    if (!trimmed) return undefined;

    // Check if token specifies tenant scope: e.g. "tenant-1:admin"
    if (trimmed.includes(":")) {
      const parts = trimmed.split(":");
      const tenantKey = parts[0]?.trim();
      const userKey = parts[1]?.trim() || "admin";
      return {
        actorId: parseId("actor", `actor-${userKey}`),
        appId: parseId("app", config.appId),
        ...(tenantKey ? { tenantId: parseId("tenant", `tenant-${tenantKey}`) } : {}),
      };
    }

    // Default local developer / admin actor
    const actorKey = trimmed.startsWith("sso-") ? trimmed : `admin-${trimmed.slice(0, 8)}`;
    return {
      actorId: parseId("actor", actorKey),
      appId: parseId("app", config.appId),
    };
  };
}
