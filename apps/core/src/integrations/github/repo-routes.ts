import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { fail, issues } from "../../auth/http.js";
import type { GitHubClient } from "./client.js";
import { withAuth, type GitHubRouteDeps } from "./route-auth.js";

const GITHUB_BASE = "/api/pro/integrations/github";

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

function registerListRoutes(app: FastifyInstance, deps: GitHubRouteDeps, getActiveClient: () => Promise<GitHubClient>) {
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
}

function registerContentRoutes(app: FastifyInstance, deps: GitHubRouteDeps, getActiveClient: () => Promise<GitHubClient>) {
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
}

function registerContentWriteRoutes(app: FastifyInstance, deps: GitHubRouteDeps, getActiveClient: () => Promise<GitHubClient>) {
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
}

/** Repositories, branches and file contents (read, create/update, delete). Writes need a browser session. */
export function registerGitHubRepoRoutes(app: FastifyInstance, deps: GitHubRouteDeps, getActiveClient: () => Promise<GitHubClient>) {
  registerListRoutes(app, deps, getActiveClient);
  registerContentRoutes(app, deps, getActiveClient);
  registerContentWriteRoutes(app, deps, getActiveClient);
}
