import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { bearer, fail, issues } from "../../auth/http.js";
import type { Account, AuthStore } from "../../auth/store.js";
import type { ElevenLabsStore } from "./store.js";

export const ELEVENLABS_BASE = "/api/pro/integrations/elevenlabs";

const saveBody = z.object({
  apiKey: z.string().trim().min(8).max(500),
}).strict();

export interface ElevenLabsRouteDeps {
  readonly accounts: Pick<AuthStore, "identify">;
  readonly elevenlabs: ElevenLabsStore;
}

type Handler = (account: Account, request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

function withAccount(deps: ElevenLabsRouteDeps, handler: Handler, sessionOnly = true) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const token = bearer(request) ?? "";
    const account = await deps.accounts.identify(token);
    if (!account?.onboarded) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again.");
    if (sessionOnly && !token.startsWith("vps_")) return fail(reply, 403, "SESSION_REQUIRED", "Only a signed-in browser session can do this.");
    try {
      return await handler(account, request, reply);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      return fail(reply, 400, "ELEVENLABS_ERROR", msg);
    }
  };
}

export function registerElevenLabsRoutes(app: FastifyInstance, deps: ElevenLabsRouteDeps) {
  app.get(ELEVENLABS_BASE, withAccount(deps, account => deps.elevenlabs.status(account.id), false));

  app.put(ELEVENLABS_BASE, withAccount(deps, async (account, request, reply) => {
    const body = saveBody.safeParse(request.body);
    if (!body.success) return fail(reply, 400, "INVALID_INPUT", issues(body.error));
    return deps.elevenlabs.save(account.id, body.data);
  }));

  app.delete(ELEVENLABS_BASE, withAccount(deps, account => deps.elevenlabs.disconnect(account.id)));
}