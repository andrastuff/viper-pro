import type { FastifyInstance } from "fastify";
import { scopeFromAuthenticatedIdentity, type EngineHttpOptions, type TrustedScope } from "viper-engine";
import { bearer, fail } from "../../../auth/http.js";
import { getActiveWorkspaceGraph } from "./memory-graph-store.js";

interface Deps {
  readonly authenticate: EngineHttpOptions["authenticate"];
  readonly resolveRoot: (scope: TrustedScope) => Promise<string>;
}

/** Exposes the in-memory code dependency graph of the currently touched project for the right UI panel. */
export function registerCodeGraphRoutes(app: FastifyInstance, deps: Deps) {
  app.get("/api/pro/code-graph", async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const token = bearer(request);
    const identity = token ? await deps.authenticate(token) : undefined;
    if (!identity) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again.");
    const query = (request.query ?? {}) as { focus?: unknown; refresh?: unknown };
    const focusFile = typeof query.focus === "string" && query.focus.trim() ? query.focus.trim().slice(0, 260) : undefined;
    const refresh = query.refresh === "1" || query.refresh === "true";
    const workspaceRoot = await deps.resolveRoot(scopeFromAuthenticatedIdentity(identity));
    return getActiveWorkspaceGraph(workspaceRoot, { ...(focusFile ? { focusFile } : {}), refresh });
  });
}
