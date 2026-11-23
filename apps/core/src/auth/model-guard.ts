import type { FastifyInstance } from "fastify";
import type { DynamicModelManager } from "../models/dynamic.js";

/**
 * Refuses to start work while the selected model has no API key (onboarding lets the owner skip the model step).
 * Without this, core used a placeholder key, the provider rejected it and the run failed with a generic
 * "could not complete this request, try again", which retrying could never fix.
 */
const STARTS_WORK = [/^\/api\/v1\/conversations\/:[^/]+\/runs$/, /^\/api\/v1\/runs\/:[^/]+\/inputs$/];
export const MODEL_KEY_MISSING = {
  code: "MODEL_KEY_NOT_CONFIGURED",
  message: "The selected AI model has no API key yet. Add one in Settings > AI model, or set it in .env and restart.",
};

export function registerModelGuard(app: FastifyInstance, models: Pick<DynamicModelManager, "configured">) {
  app.addHook("preHandler", async (request, reply) => {
    if (request.method !== "POST" || models.configured()) return;
    const route = request.routeOptions.url ?? "";
    if (STARTS_WORK.some((pattern) => pattern.test(route))) return reply.code(409).send({ error: MODEL_KEY_MISSING });
  });
}
