import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { bearer, fail, issues, type AuthRouteDeps } from "../../auth/http.js";
import type { Account } from "../../auth/store.js";
import { GoogleCredentials } from "./credentials.js";
import { codeFromRedirect, GOOGLE_SERVICES, GoogleOAuthError, parseClient, servicesIn, type GoogleClient } from "./oauth.js";

/**
 * Settings → Plugins → Google: the owner's OAuth client (bring your own) and the connection. Every change needs a
 * browser session: an agent holding an API token can read the status but never swap the client or connect accounts.
 */
const clientBody = z.union([
  z.object({ json: z.string().min(20).max(10_000) }).strict(),
  z.object({ clientId: z.string().max(220), clientSecret: z.string().max(220), type: z.enum(["desktop", "web"]).optional() }).strict(),
]);
const authorizeBody = z.object({ services: z.array(z.enum(GOOGLE_SERVICES)).min(1).max(GOOGLE_SERVICES.length), origin: z.string().url().max(300) }).strict();
const callbackBody = z.union([
  z.object({ code: z.string().min(4).max(2000), state: z.string().min(8).max(200) }).strict(),
  z.object({ redirected: z.string().min(10).max(4000) }).strict(),
]);
/** Path of the UI route that receives Google's redirect (apps/ui/src/app/api/integrations/google/callback). */
export const CALLBACK_PATH = "/api/integrations/google/callback";
/** Hosted Viper + Desktop client: Google may only redirect to loopback; the page fails and the user pastes the URL. */
const PASTE_REDIRECT = "http://localhost:47615/viper-google-callback";

type Handler = (account: Account, request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;
function withOwner(deps: AuthRouteDeps, handler: Handler, sessionOnly = true) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const token = bearer(request) ?? "";
    const account = await deps.store.identify(token);
    if (!account?.onboarded) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again.");
    if (sessionOnly && !token.startsWith("vps_")) return fail(reply, 403, "SESSION_REQUIRED", "Only a signed-in browser session can do this.");
    try { return await handler(account, request, reply); }
    catch (error) {
      if (error instanceof GoogleOAuthError) return fail(reply, 400, error.code, error.message);
      throw error;
    }
  };
}

const loopback = (hostname: string) => hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";

/** Where Google sends the browser back, and whether that lands on Viper ("redirect") or needs the paste step. */
export function redirectFor(client: GoogleClient, origin: string): { redirectUri: string; mode: "redirect" | "paste" } {
  const url = new URL(origin);
  const own = `${url.origin}${CALLBACK_PATH}`;
  if (client.type === "web" || loopback(url.hostname)) return { redirectUri: own, mode: "redirect" };
  return { redirectUri: PASTE_REDIRECT, mode: "paste" };
}

export function registerGoogleRoutes(app: FastifyInstance, deps: AuthRouteDeps): GoogleCredentials {
  const google = deps.google ?? new GoogleCredentials(deps.store, deps.box);
  const base = "/api/pro/integrations/google";
  app.get(base, withOwner(deps, async (account) => status(google, account), false));
  app.put(`${base}/client`, withOwner(deps, async (account, request, reply) => {
    if (account.role !== "owner") return fail(reply, 403, "OWNER_REQUIRED", "Only the owner can change the server's OAuth client.");
    const body = clientBody.safeParse(request.body);
    if (!body.success) return fail(reply, 400, "INVALID_INPUT", issues(body.error));
    await google.saveClient(parseClient(body.data));
    await deps.onGoogleChanged?.();
    return status(google, account);
  }));
  app.delete(`${base}/client`, withOwner(deps, async (account, _request, reply) => {
    if (account.role !== "owner") return fail(reply, 403, "OWNER_REQUIRED", "Only the owner can remove the server's OAuth client.");
    await google.removeClient(account.id);
    await deps.onGoogleChanged?.();
    return status(google, account);
  }));
  app.post(`${base}/authorize`, withOwner(deps, async (account, request, reply) => {
    const body = authorizeBody.safeParse(request.body);
    if (!body.success) return fail(reply, 400, "INVALID_INPUT", issues(body.error));
    const client = await google.client();
    if (!client) return fail(reply, 400, "GOOGLE_CLIENT_MISSING", "Add your Google OAuth client first.");
    const target = redirectFor(client, body.data.origin);
    return { authUrl: await google.begin(account.id, body.data.services, target.redirectUri), ...target };
  }));
  app.post(`${base}/callback`, withOwner(deps, async (account, request, reply) => {
    const body = callbackBody.safeParse(request.body);
    if (!body.success) return fail(reply, 400, "INVALID_INPUT", issues(body.error));
    const answer = "redirected" in body.data ? codeFromRedirect(body.data.redirected) : body.data;
    if ("error" in answer) return fail(reply, 400, "GOOGLE_REDIRECT_INVALID", answer.error);
    await google.complete(account.id, answer.code, answer.state);
    await deps.onGoogleChanged?.(account.actorId);
    return status(google, account);
  }));
  app.delete(`${base}/connection`, withOwner(deps, async (account) => {
    await google.disconnect(account.id);
    await deps.onGoogleChanged?.(account.actorId);
    return status(google, account);
  }));
  return google;
}

async function status(google: GoogleCredentials, account: Account) {
  const client = await google.client();
  const connection = await google.connection(account.id);
  return {
    client: client ? { configured: true, type: client.type, clientId: maskId(client.clientId), rawClientId: client.clientId, shared: google.shared() !== null } : { configured: false },
    connection: connection ? { connected: true, email: connection.email, services: servicesIn(connection.scopes), connectedAt: connection.connectedAt }
      : { connected: false, services: [] },
    callbackPath: CALLBACK_PATH,
  };
}

/** Enough to recognise the client, never the secret. */
function maskId(clientId: string): string {
  const [head = ""] = clientId.split(".apps.");
  return `${head.slice(0, 8)}…${head.slice(-4)}.apps.googleusercontent.com`;
}
