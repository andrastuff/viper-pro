import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { toolFailure } from "../../server/tool-errors.js";
import { DetailedToolError } from "../../tools/os/tool-error.js";
import { GitHubClient } from "./client.js";
import type { GitHubCredentials } from "./credentials.js";

async function githubResult(work: () => Promise<unknown>) {
  try {
    const data = await work();
    return {
      structuredContent: { kind: "viper_github_v1", data },
      content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
    };
  } catch (error) {
    return toolFailure(error);
  }
}

async function clientFor(credentials: GitHubCredentials): Promise<GitHubClient> {
  const token = await credentials.getToken();
  if (!token) {
    // A detailed error, so the agent can tell the user what to do instead of seeing a generic failure.
    throw new DetailedToolError("GitHub is not connected.", "GitHub belum terhubung. Hubungkan akun GitHub (login, PAT atau gh CLI) di Pengaturan → Plugins terlebih dahulu.");
  }
  return new GitHubClient(token);
}

type Schema = ReturnType<typeof z.string>;

/** Connection status, repositories, branches and file contents (read only). */
function registerReadTools(server: McpServer, credentials: GitHubCredentials, owner: Schema, repo: Schema): void {
  server.registerTool(
    "github_status",
    {
      description: "Check GitHub connection status, authenticated user, and local gh CLI availability.",
      inputSchema: z.object({}).strict(),
      annotations: { readOnlyHint: true },
    },
    () => githubResult(() => credentials.getStatus()),
  );

  server.registerTool(
    "github_list_repos",
    {
      description: "List GitHub repositories accessible to the connected account.",
      inputSchema: z.object({ limit: z.number().int().min(1).max(100).optional() }).strict(),
      annotations: { readOnlyHint: true },
    },
    (args) => githubResult(async () => (await clientFor(credentials)).listRepos(args.limit ?? 50)),
  );

  server.registerTool(
    "github_list_branches",
    {
      description: "List branches in a GitHub repository.",
      inputSchema: z.object({ owner, repo }).strict(),
      annotations: { readOnlyHint: true },
    },
    (args) => githubResult(async () => (await clientFor(credentials)).listBranches(args.owner, args.repo)),
  );

  server.registerTool(
    "github_get_content",
    {
      description: "Read a file or list a directory directly from a GitHub repository.",
      inputSchema: z.object({
        owner,
        repo,
        path: z.string().default(""),
        ref: z.string().optional(),
      }).strict(),
      annotations: { readOnlyHint: true },
    },
    (args) => githubResult(async () => (await clientFor(credentials)).getContent(args.owner, args.repo, args.path, args.ref)),
  );
}

/** Create or update a file (needs the user's approval). */
function registerPutFileTool(server: McpServer, credentials: GitHubCredentials, owner: Schema, repo: Schema): void {
  server.registerTool(
    "github_put_file",
    {
      description: "Create or update a file directly in a GitHub repository with a commit. Auto-resolves existing file SHA if omitted.",
      inputSchema: z.object({
        owner,
        repo,
        path: z.string().min(1),
        content: z.string(),
        message: z.string().min(1),
        branch: z.string().optional(),
        sha: z.string().optional(),
      }).strict(),
      annotations: { readOnlyHint: false },
    },
    (args) =>
      githubResult(async () => {
        const client = await clientFor(credentials);
        let sha = args.sha;
        if (!sha) {
          try {
            const existing = await client.getContent(args.owner, args.repo, args.path, args.branch);
            if (!Array.isArray(existing) && existing.type === "file") {
              sha = existing.sha;
            }
          } catch {
            // File does not exist yet; create new file without sha
          }
        }
        return client.putContent({
          owner: args.owner,
          repo: args.repo,
          path: args.path,
          content: args.content,
          message: args.message,
          ...(args.branch ? { branch: args.branch } : {}),
          ...(sha ? { sha } : {}),
        });
      }),
  );
}

/** Delete a file (needs the user's approval). */
function registerDeleteFileTool(server: McpServer, credentials: GitHubCredentials, owner: Schema, repo: Schema): void {
  server.registerTool(
    "github_delete_file",
    {
      description: "Delete a file directly from a GitHub repository.",
      inputSchema: z.object({
        owner,
        repo,
        path: z.string().min(1),
        message: z.string().min(1),
        sha: z.string().min(1),
        branch: z.string().optional(),
      }).strict(),
      annotations: { readOnlyHint: false },
    },
    (args) =>
      githubResult(async () =>
        (await clientFor(credentials)).deleteContent({
          owner: args.owner,
          repo: args.repo,
          path: args.path,
          message: args.message,
          sha: args.sha,
          ...(args.branch ? { branch: args.branch } : {}),
        }),
      ),
  );
}

/** Create/update and delete files. */
function registerFileWriteTools(server: McpServer, credentials: GitHubCredentials, owner: Schema, repo: Schema): void {
  registerPutFileTool(server, credentials, owner, repo);
  registerDeleteFileTool(server, credentials, owner, repo);
}

/** Branches and pull requests. */
function registerBranchAndPullTools(server: McpServer, credentials: GitHubCredentials, owner: Schema, repo: Schema): void {
  server.registerTool(
    "github_create_branch",
    {
      description: "Create a new branch in a GitHub repository from an existing branch.",
      inputSchema: z.object({
        owner,
        repo,
        branch: z.string().min(1),
        fromBranch: z.string().optional(),
      }).strict(),
      annotations: { readOnlyHint: false },
    },
    (args) => githubResult(async () => (await clientFor(credentials)).createBranch(args.owner, args.repo, args.branch, args.fromBranch)),
  );

  server.registerTool(
    "github_list_pulls",
    {
      description: "List pull requests in a GitHub repository.",
      inputSchema: z.object({
        owner,
        repo,
        state: z.enum(["open", "closed", "all"]).optional(),
      }).strict(),
      annotations: { readOnlyHint: true },
    },
    (args) => githubResult(async () => (await clientFor(credentials)).listPullRequests(args.owner, args.repo, args.state ?? "open")),
  );

  server.registerTool(
    "github_create_pull",
    {
      description: "Create a pull request in a GitHub repository.",
      inputSchema: z.object({
        owner,
        repo,
        title: z.string().min(1),
        head: z.string().min(1),
        base: z.string().min(1),
        body: z.string().optional(),
      }).strict(),
      annotations: { readOnlyHint: false },
    },
    (args) =>
      githubResult(async () =>
        (await clientFor(credentials)).createPullRequest({
          owner: args.owner,
          repo: args.repo,
          title: args.title,
          head: args.head,
          base: args.base,
          ...(args.body ? { body: args.body } : {}),
        }),
      ),
  );
}

/** Issues. */
function registerIssueTools(server: McpServer, credentials: GitHubCredentials, owner: Schema, repo: Schema): void {
  server.registerTool(
    "github_list_issues",
    {
      description: "List issues in a GitHub repository.",
      inputSchema: z.object({
        owner,
        repo,
        state: z.enum(["open", "closed", "all"]).optional(),
      }).strict(),
      annotations: { readOnlyHint: true },
    },
    (args) => githubResult(async () => (await clientFor(credentials)).listIssues(args.owner, args.repo, args.state ?? "open")),
  );

  server.registerTool(
    "github_create_issue",
    {
      description: "Create a new issue in a GitHub repository.",
      inputSchema: z.object({
        owner,
        repo,
        title: z.string().min(1),
        body: z.string().optional(),
      }).strict(),
      annotations: { readOnlyHint: false },
    },
    (args) =>
      githubResult(async () =>
        (await clientFor(credentials)).createIssue({
          owner: args.owner,
          repo: args.repo,
          title: args.title,
          ...(args.body ? { body: args.body } : {}),
        }),
      ),
  );
}

/** Registers GitHub read, edit, branch, PR, and issue MCP tools for direct agent access. */
export function registerGitHubTools(server: McpServer, credentials: GitHubCredentials): void {
  const owner = z.string().min(1).max(100).describe("GitHub repository owner/org");
  const repo = z.string().min(1).max(100).describe("GitHub repository name");
  registerReadTools(server, credentials, owner, repo);
  registerFileWriteTools(server, credentials, owner, repo);
  registerBranchAndPullTools(server, credentials, owner, repo);
  registerIssueTools(server, credentials, owner, repo);
}
