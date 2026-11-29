import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { bearer, fail, issues } from "../../auth/http.js";
import type { Account, AuthStore } from "../../auth/store.js";
import type { SecretBox } from "../../auth/crypto.js";
import { GitHubCredentials } from "./credentials.js";
import { GitHubClient } from "./client.js";

export const GITHUB_BASE = "/api/pro/integrations/github";

export interface GitHubRouteDeps {
  readonly store: Pick<AuthStore, "identify" | "setting" | "saveSetting">;
  readonly box: SecretBox;
  readonly github?: GitHubCredentials;
}

type Handler<P = unknown> = (
  account: Account,
  request: FastifyRequest<{ Params: P }>,
  reply: FastifyReply,
) => Promise<unknown>;

function withAuth<P = unknown>(deps: GitHubRouteDeps, handler: Handler<P>, sessionOnly = true) {
  return async (request: FastifyRequest<{ Params: P }>, reply: FastifyReply) => {
    const token = bearer(request) ?? "";
    const account = await deps.store.identify(token);
    if (!account?.onboarded) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again.");
    if (sessionOnly && !token.startsWith("vps_")) return fail(reply, 403, "SESSION_REQUIRED", "Only a signed-in browser session can do this.");
    try {
      return await handler(account, request, reply);
    } catch (error) {
      const message = (error as Error).message || "Unknown error";
      return fail(reply, 400, "GITHUB_ERROR", message);
    }
  };
}

const connectBodySchema = z.object({
  token: z.string().trim().optional(),
  useLocalGh: z.boolean().optional(),
});

const putContentSchema = z.object({
  message: z.string().min(1, "Commit message diperlukan"),
  content: z.string(),
  branch: z.string().optional(),
  sha: z.string().optional(),
});

const createBranchSchema = z.object({
  branch: z.string().min(1, "Nama branch diperlukan"),
  fromBranch: z.string().optional(),
});

const createPrSchema = z.object({
  title: z.string().min(1, "Judul PR diperlukan"),
  head: z.string().min(1, "Head branch diperlukan"),
  base: z.string().min(1, "Base branch diperlukan"),
  body: z.string().optional(),
});

const createIssueSchema = z.object({
  title: z.string().min(1, "Judul issue diperlukan"),
  body: z.string().optional(),
});

export function registerGitHubRoutes(app: FastifyInstance, deps: GitHubRouteDeps): GitHubCredentials {
  const github = deps.github ?? new GitHubCredentials(deps.store, deps.box);

  async function getActiveClient(): Promise<GitHubClient> {
    const token = await github.getToken();
    if (!token) {
      throw new Error("GitHub belum terhubung. Silakan hubungkan token akun GitHub terlebih dahulu.");
    }
    return new GitHubClient(token);
  }

  // 1. Status
  app.get(GITHUB_BASE, withAuth(deps, async () => {
    return github.getStatus();
  }, false));

  // 2. Connect
  app.post(`${GITHUB_BASE}/connect`, withAuth(deps, async (_account, request, reply) => {
    const parsed = connectBodySchema.safeParse(request.body);
    if (!parsed.success) return fail(reply, 400, "INVALID_INPUT", issues(parsed.error));

    let tokenToUse: string | undefined;
    let authType: "pat" | "gh_cli" = "pat";

    if (parsed.data.useLocalGh) {
      const local = await GitHubCredentials.detectLocalGh();
      if (!local.available || !local.token) {
        return fail(reply, 400, "GH_CLI_NOT_FOUND", "gh CLI tidak terdeteksi atau belum login (gh auth login).");
      }
      tokenToUse = local.token;
      authType = "gh_cli";
    } else if (parsed.data.token) {
      tokenToUse = parsed.data.token;
      authType = "pat";
    } else {
      return fail(reply, 400, "TOKEN_REQUIRED", "Harap masukkan Personal Access Token atau pilih koneksi gh CLI.");
    }

    const verification = await GitHubCredentials.verifyToken(tokenToUse);
    if (!verification.ok || !verification.user) {
      return fail(reply, 400, "INVALID_TOKEN", verification.error || "Token GitHub tidak valid atau tidak memiliki akses.");
    }

    await github.save({
      token: tokenToUse,
      authType,
      user: verification.user,
      connectedAt: new Date().toISOString(),
      ...(verification.scopes && verification.scopes.length > 0 ? { scopes: verification.scopes } : {}),
    });

    return {
      ok: true,
      user: verification.user,
      scopes: verification.scopes,
      authType,
    };
  }));

  // 3. Disconnect
  const disconnectHandler = withAuth(deps, async () => {
    await github.delete();
    return { ok: true };
  });
  app.post(`${GITHUB_BASE}/disconnect`, disconnectHandler);
  app.delete(GITHUB_BASE, disconnectHandler);

  // 4. Repos
  app.get(`${GITHUB_BASE}/repos`, withAuth(deps, async (account, request) => {
    const client = await getActiveClient();
    const query = (request.query ?? {}) as { limit?: string };
    const limit = query.limit ? Number.parseInt(query.limit, 10) : 100;
    const repos = await client.listRepos(limit);
    return { repos };
  }, false));

  // 5. Branches
  app.get<{ Params: { owner: string; repo: string } }>(
    `${GITHUB_BASE}/repos/:owner/:repo/branches`,
    withAuth(deps, async (_account, request) => {
      const client = await getActiveClient();
      const { owner, repo } = request.params;
      const branches = await client.listBranches(owner, repo);
      return { branches };
    }, false),
  );

  // 6. Contents (Root or Wildcard)
  const getContentHandler = withAuth(deps, async (_account, request) => {
    const client = await getActiveClient();
    const params = request.params as { owner: string; repo: string; "*"?: string };
    const query = (request.query ?? {}) as { ref?: string };
    const path = params["*"] ?? "";
    const content = await client.getContent(params.owner, params.repo, path, query.ref);
    return { content };
  }, false);

  app.get<{ Params: { owner: string; repo: string } }>(`${GITHUB_BASE}/repos/:owner/:repo/contents`, getContentHandler);
  app.get<{ Params: { owner: string; repo: string; "*": string } }>(`${GITHUB_BASE}/repos/:owner/:repo/contents/*`, getContentHandler);

  // 7. Edit / Put Content (Create or Update File)
  app.put<{ Params: { owner: string; repo: string; "*": string } }>(
    `${GITHUB_BASE}/repos/:owner/:repo/contents/*`,
    withAuth(deps, async (_account, request, reply) => {
      const parsed = putContentSchema.safeParse(request.body);
      if (!parsed.success) return fail(reply, 400, "INVALID_INPUT", issues(parsed.error));

      const client = await getActiveClient();
      const { owner, repo } = request.params;
      const path = request.params["*"] ?? "";

      const result = await client.putContent({
        owner,
        repo,
        path,
        message: parsed.data.message,
        content: parsed.data.content,
        ...(parsed.data.branch ? { branch: parsed.data.branch } : {}),
        ...(parsed.data.sha ? { sha: parsed.data.sha } : {}),
      });

      return { ok: true, ...result };
    }),
  );

  // 8. Delete Content
  app.delete<{ Params: { owner: string; repo: string; "*": string } }>(
    `${GITHUB_BASE}/repos/:owner/:repo/contents/*`,
    withAuth(deps, async (_account, request, reply) => {
      const body = (request.body ?? {}) as { message?: string; sha?: string; branch?: string };
      if (!body.sha || !body.message) {
        return fail(reply, 400, "INVALID_INPUT", "sha dan commit message wajib disertakan untuk menghapus file.");
      }

      const client = await getActiveClient();
      const { owner, repo } = request.params;
      const path = request.params["*"] ?? "";

      const result = await client.deleteContent({
        owner,
        repo,
        path,
        message: body.message,
        sha: body.sha,
        ...(body.branch ? { branch: body.branch } : {}),
      });

      return { ok: true, ...result };
    }),
  );

  // 9. Create Branch
  app.post<{ Params: { owner: string; repo: string } }>(
    `${GITHUB_BASE}/repos/:owner/:repo/branches`,
    withAuth(deps, async (_account, request, reply) => {
      const parsed = createBranchSchema.safeParse(request.body);
      if (!parsed.success) return fail(reply, 400, "INVALID_INPUT", issues(parsed.error));

      const client = await getActiveClient();
      const { owner, repo } = request.params;
      const result = await client.createBranch(owner, repo, parsed.data.branch, parsed.data.fromBranch);
      return { ok: true, ...result };
    }),
  );

  // 10. Pull Requests
  app.get<{ Params: { owner: string; repo: string } }>(
    `${GITHUB_BASE}/repos/:owner/:repo/pulls`,
    withAuth(deps, async (_account, request) => {
      const client = await getActiveClient();
      const query = (request.query ?? {}) as { state?: string };
      const { owner, repo } = request.params;
      const pulls = await client.listPullRequests(owner, repo, query.state ?? "open");
      return { pulls };
    }, false),
  );

  app.post<{ Params: { owner: string; repo: string } }>(
    `${GITHUB_BASE}/repos/:owner/:repo/pulls`,
    withAuth(deps, async (_account, request, reply) => {
      const parsed = createPrSchema.safeParse(request.body);
      if (!parsed.success) return fail(reply, 400, "INVALID_INPUT", issues(parsed.error));

      const client = await getActiveClient();
      const { owner, repo } = request.params;
      const result = await client.createPullRequest({
        owner,
        repo,
        title: parsed.data.title,
        head: parsed.data.head,
        base: parsed.data.base,
        ...(parsed.data.body ? { body: parsed.data.body } : {}),
      });
      return { ok: true, pull: result };
    }),
  );

  // 11. Issues
  app.get<{ Params: { owner: string; repo: string } }>(
    `${GITHUB_BASE}/repos/:owner/:repo/issues`,
    withAuth(deps, async (_account, request) => {
      const client = await getActiveClient();
      const query = (request.query ?? {}) as { state?: string };
      const { owner, repo } = request.params;
      const issuesList = await client.listIssues(owner, repo, query.state ?? "open");
      return { issues: issuesList };
    }, false),
  );

  app.post<{ Params: { owner: string; repo: string } }>(
    `${GITHUB_BASE}/repos/:owner/:repo/issues`,
    withAuth(deps, async (_account, request, reply) => {
      const parsed = createIssueSchema.safeParse(request.body);
      if (!parsed.success) return fail(reply, 400, "INVALID_INPUT", issues(parsed.error));

      const client = await getActiveClient();
      const { owner, repo } = request.params;
      const result = await client.createIssue({
        owner,
        repo,
        title: parsed.data.title,
        ...(parsed.data.body ? { body: parsed.data.body } : {}),
      });
      return { ok: true, issue: result };
    }),
  );

  return github;
}
