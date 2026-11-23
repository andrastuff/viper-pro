import type { FastifyInstance } from "fastify";
import type { FastifyRequest } from "fastify";

/**
 * Refuses to start work while the selected model has no API key (onboarding lets the owner skip the model step).
 * Without this, core used a placeholder key, the provider rejected it and the run failed with a generic
 * "could not complete this request, try again", which retrying could never fix.
 */
const STARTS_WORK = /^\/api\/v1\/conversations\/:[^/]+\/runs$/;
export const MODEL_KEY_MISSING = {
  code: "MODEL_KEY_NOT_CONFIGURED",
  message: "The selected AI model has no API key yet. Add one in Settings > AI model, or set it in .env and restart.",
};

export function registerModelGuard(app: FastifyInstance, configured: (request: FastifyRequest) => Promise<boolean>) {
  app.addHook("preHandler", async (request, reply) => {
    if (request.method !== "POST") return;
    const route = request.routeOptions.url ?? "";
    if (STARTS_WORK.test(route) && !await configured(request)) return reply.code(409).send({ error: MODEL_KEY_MISSING });
  });
}
