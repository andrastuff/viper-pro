import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { bearer, fail, issues } from "../../auth/http.js";
import type { Account, AuthStore } from "../../auth/store.js";
import type { EmailStore } from "./store.js";

export const EMAIL_BASE = "/api/pro/integrations/email";

const saveBody = z.object({
  host: z.string().trim().min(1).max(200),
  port: z.number().int().min(1).max(65535),
  secure: z.boolean(),
  user: z.string().trim().min(1).max(200),
  pass: z.string().max(500).optional(),
  from: z.string().trim().min(3).max(200),
  defaultRecipient: z.string().trim().max(200).optional(),
}).strict();

const testBody = z.object({
  to: z.string().trim().max(200).optional(),
}).strict();

export interface EmailRouteDeps {
  readonly accounts: Pick<AuthStore, "identify">;
  readonly emails: EmailStore;
}

type Handler = (account: Account, request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

function withAccount(deps: EmailRouteDeps, handler: Handler, sessionOnly = true) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const token = bearer(request) ?? "";
    const account = await deps.accounts.identify(token);
    if (!account?.onboarded) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again.");
    if (sessionOnly && !token.startsWith("vps_")) return fail(reply, 403, "SESSION_REQUIRED", "Only a signed-in browser session can do this.");
    try {
      return await handler(account, request, reply);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      return fail(reply, 400, "EMAIL_ERROR", msg);
    }
  };
}

export function registerEmailRoutes(app: FastifyInstance, deps: EmailRouteDeps) {
  app.get(EMAIL_BASE, withAccount(deps, account => deps.emails.status(account.id), false));

  app.put(EMAIL_BASE, withAccount(deps, async (account, request, reply) => {
    const body = saveBody.safeParse(request.body);
    if (!body.success) return fail(reply, 400, "INVALID_INPUT", issues(body.error));
    return deps.emails.save(account.id, body.data);
  }));

  app.post(`${EMAIL_BASE}/test`, withAccount(deps, async (account, request, reply) => {
    const body = testBody.safeParse(request.body ?? {});
    if (!body.success) return fail(reply, 400, "INVALID_INPUT", issues(body.error));
    const to = body.data.to || undefined;
    const res = await deps.emails.send(account.id, {
      ...(to ? { to } : {}),
      subject: "[Viper Pro] Tes Koneksi Email SMTP",
      body: `Halo,\n\nEmail ini dikirim otomatis oleh Viper Pro (${account.email}) untuk memastikan konfigurasi SMTP berjalan lancar.\n\nWaktu: ${new Date().toISOString()}\n`,
    });
    return { sent: true, to: res.to };
  }));

  app.delete(EMAIL_BASE, withAccount(deps, account => deps.emails.disconnect(account.id)));
}
