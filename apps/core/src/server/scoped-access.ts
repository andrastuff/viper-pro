import { randomBytes } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { TrustedScope } from "viper-engine";
import { assertTrustedScope } from "viper-engine";
import { internalAccess } from "./internal-access.js";
/** Credentials are issued by the trusted engine boundary, never from MCP arguments. */
export function scopedAccess() {
  const root = internalAccess(), scopes = new Map<string, TrustedScope>(), tokens = new Map<string, string>();
  const bearer = (req: IncomingMessage) => req.headers.authorization?.replace(/^Bearer /, "") ?? "";
  return { token: root.token,
    issue(scope: TrustedScope) {
      assertTrustedScope(scope);
      const key = JSON.stringify([scope.actorId, scope.appId, scope.tenantId ?? ""]);
      const existing = tokens.get(key); if (existing) return existing;
      if (scopes.size >= 1000) throw new Error("Internal scoped credential capacity reached");
      const token = randomBytes(32).toString("hex"); scopes.set(token, scope); tokens.set(key, token); return token;
    },
    scope(req: IncomingMessage) { return req.headers.origin === undefined ? scopes.get(bearer(req)) : undefined; },
    accepts(req: IncomingMessage) { return req.headers.origin === undefined && (root.accepts(req) || scopes.has(bearer(req))); },
  };
}
