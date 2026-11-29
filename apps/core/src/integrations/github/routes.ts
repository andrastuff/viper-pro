import type { FastifyInstance } from "fastify";
import { GitHubCredentials } from "./credentials.js";
import { GitHubOAuth } from "./oauth.js";
import { registerGitHubCollabRoutes } from "./collab-routes.js";
import { registerGitHubConnectionRoutes } from "./connection-routes.js";
import { registerGitHubRepoRoutes } from "./repo-routes.js";
import { activeClientOf, type GitHubRouteDeps } from "./route-auth.js";

export const GITHUB_BASE = "/api/pro/integrations/github";

export type { GitHubRouteDeps };

export function registerGitHubRoutes(app: FastifyInstance, deps: GitHubRouteDeps): GitHubCredentials {
  const github = deps.github ?? new GitHubCredentials(deps.store, deps.box);
  const oauth = deps.oauth ?? new GitHubOAuth();
  const getActiveClient = activeClientOf(github);

  registerGitHubConnectionRoutes(app, deps, github, oauth);
  registerGitHubRepoRoutes(app, deps, getActiveClient);
  registerGitHubCollabRoutes(app, deps, getActiveClient);
  return github;
}
