import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { fail, issues } from "../../auth/http.js";
import { GitHubCredentials } from "./credentials.js";
import type { GitHubOAuth } from "./oauth.js";
import { withAuth, type GitHubRouteDeps } from "./route-auth.js";

const GITHUB_BASE = "/api/pro/integrations/github";
/** Path of the UI route that receives GitHub's redirect (apps/ui/src/app/api/integrations/github/callback). */
export const GITHUB_CALLBACK_PATH = "/api/integrations/github/callback";
const oauthAuthorizeSchema = z.object({ origin: z.string().url().max(300) }).strict();
const oauthCallbackSchema = z.object({ code: z.string().min(4).max(2000), state: z.string().min(8).max(200) }).strict();

/** "Sign in with GitHub": the browser goes to GitHub's login page and returns to the UI's callback page. */
export function registerGitHubOAuthRoutes(app: FastifyInstance, deps: GitHubRouteDeps, github: GitHubCredentials, oauth: GitHubOAuth) {
  app.post(`${GITHUB_BASE}/oauth/authorize`, withAuth(deps, async (_account, request, reply) => {
    const parsed = oauthAuthorizeSchema.safeParse(request.body);
    if (!parsed.success) return fail(reply, 400, "INVALID_INPUT", issues(parsed.error));
    const redirectUri = `${new URL(parsed.data.origin).origin}${GITHUB_CALLBACK_PATH}`;
    return { authUrl: oauth.begin(redirectUri), redirectUri };
  }));
  app.post(`${GITHUB_BASE}/oauth/callback`, withAuth(deps, async (_account, request, reply) => {
    const parsed = oauthCallbackSchema.safeParse(request.body);
    if (!parsed.success) return fail(reply, 400, "INVALID_INPUT", issues(parsed.error));
    const token = await oauth.complete(parsed.data.code, parsed.data.state);
    const verification = await GitHubCredentials.verifyToken(token);
    if (!verification.ok || !verification.user) return fail(reply, 400, "INVALID_TOKEN", verification.error || "GitHub did not accept the new sign-in.");
    await github.save({ token, authType: "oauth", user: verification.user, connectedAt: new Date().toISOString(),
      ...(verification.scopes && verification.scopes.length > 0 ? { scopes: verification.scopes } : {}) });
    return { ok: true, user: verification.user };
  }));
}
