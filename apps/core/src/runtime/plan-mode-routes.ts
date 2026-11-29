import type { registerArtifactRoute } from "../artifacts/route.js";
import { bearer, fail } from "../auth/http.js";
import { sharedPlanLock } from "./plan-lock.js";

type Authenticate = Parameters<typeof registerArtifactRoute>[1]["authenticate"];

/** Plan Mode: read the lock state, and lock or approve it, for the signed-in actor. */
export function registerPlanModeRoutes(app: Parameters<typeof registerArtifactRoute>[0], authenticate: Authenticate) {
  app.get("/api/pro/plan-mode", async (request, reply) => {
    const token = bearer(request) ?? "";
    const identity = token ? await authenticate(token) : undefined;
    if (!identity) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again.");
    return { ok: true, locked: sharedPlanLock.isLocked(identity.actorId) };
  });
  app.post("/api/pro/plan-mode", async (request, reply) => {
    const token = bearer(request) ?? "";
    const identity = token ? await authenticate(token) : undefined;
    if (!identity) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again.");
    const body = (request.body ?? {}) as { locked?: boolean };
    if (body.locked) sharedPlanLock.lock(identity.actorId);
    else sharedPlanLock.approve(identity.actorId);
    return { ok: true, locked: sharedPlanLock.isLocked(identity.actorId) };
  });
}
