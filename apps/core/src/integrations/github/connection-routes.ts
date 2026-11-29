import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { fail, issues } from "../../auth/http.js";
import { GitHubCredentials } from "./credentials.js";
import { registerGitHubOAuthRoutes } from "./oauth-routes.js";
import type { GitHubOAuth } from "./oauth.js";
import { withAuth, type GitHubRouteDeps } from "./route-auth.js";

const GITHUB_BASE = "/api/pro/integrations/github";

const connectBodySchema = z.object({
  token: z.string().trim().optional(),
  useLocalGh: z.boolean().optional(),
});

type ConnectBody = z.infer<typeof connectBodySchema>;
type Resolved = { readonly token: string; readonly authType: "pat" | "gh_cli" } | { readonly code: string; readonly message: string };

/** The token to connect with: the machine's `gh` login when asked for, else the pasted personal access token. */
async function resolveToken(body: ConnectBody): Promise<Resolved> {
  if (body.useLocalGh) {
    const local = await GitHubCredentials.detectLocalGh();
    if (!local.available || !local.token) return { code: "GH_CLI_NOT_FOUND", message: "gh CLI tidak terdeteksi atau belum login (gh auth login)." };
    return { token: local.token, authType: "gh_cli" };
  }
  if (body.token) return { token: body.token, authType: "pat" };
  return { code: "TOKEN_REQUIRED", message: "Harap masukkan Personal Access Token atau pilih koneksi gh CLI." };
}

/** Status, "Sign in with GitHub", connect with a token or gh CLI, and disconnect. */
export function registerGitHubConnectionRoutes(app: FastifyInstance, deps: GitHubRouteDeps, github: GitHubCredentials, oauth: GitHubOAuth) {
  app.get(GITHUB_BASE, withAuth(deps, async () => {
    return { ...(await github.getStatus()), oauthAvailable: oauth.available() };
  }, false));

  registerGitHubOAuthRoutes(app, deps, github, oauth);

  app.post(`${GITHUB_BASE}/connect`, withAuth(deps, async (_account, request, reply) => {
    const parsed = connectBodySchema.safeParse(request.body);
    if (!parsed.success) return fail(reply, 400, "INVALID_INPUT", issues(parsed.error));
    const resolved = await resolveToken(parsed.data);
    if ("code" in resolved) return fail(reply, 400, resolved.code, resolved.message);

    const verification = await GitHubCredentials.verifyToken(resolved.token);
    if (!verification.ok || !verification.user) {
      return fail(reply, 400, "INVALID_TOKEN", verification.error || "Token GitHub tidak valid atau tidak memiliki akses.");
    }
    await github.save({
      token: resolved.token,
      authType: resolved.authType,
      user: verification.user,
      connectedAt: new Date().toISOString(),
      ...(verification.scopes && verification.scopes.length > 0 ? { scopes: verification.scopes } : {}),
    });
    return { ok: true, user: verification.user, scopes: verification.scopes, authType: resolved.authType };
  }));

  const disconnectHandler = withAuth(deps, async () => {
    await github.delete();
    return { ok: true };
  });
  app.post(`${GITHUB_BASE}/disconnect`, disconnectHandler);
  app.delete(GITHUB_BASE, disconnectHandler);
}
