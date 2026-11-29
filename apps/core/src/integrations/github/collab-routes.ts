import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { fail, issues } from "../../auth/http.js";
import type { GitHubClient } from "./client.js";
import { withAuth, type GitHubRouteDeps } from "./route-auth.js";

const GITHUB_BASE = "/api/pro/integrations/github";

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

function registerPullRequestRoutes(app: FastifyInstance, deps: GitHubRouteDeps, getActiveClient: () => Promise<GitHubClient>) {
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
}

function registerIssueRoutes(app: FastifyInstance, deps: GitHubRouteDeps, getActiveClient: () => Promise<GitHubClient>) {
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
}

/** Pull requests and issues: list, and create (create needs a browser session). */
export function registerGitHubCollabRoutes(app: FastifyInstance, deps: GitHubRouteDeps, getActiveClient: () => Promise<GitHubClient>) {
  registerPullRequestRoutes(app, deps, getActiveClient);
  registerIssueRoutes(app, deps, getActiveClient);
}
