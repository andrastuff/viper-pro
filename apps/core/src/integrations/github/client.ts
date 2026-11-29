import type { GitHubBranchSummary, GitHubFileItem, GitHubIssueSummary, GitHubPRSummary, GitHubRepoSummary } from "./client-types.js";
import { toBranch, toFile, toFileListing, toIssue, toPull, toRepo } from "./client-mappers.js";

export type { GitHubBranchSummary, GitHubFileItem, GitHubIssueSummary, GitHubPRSummary, GitHubRepoSummary } from "./client-types.js";

export class GitHubClient {
  constructor(private readonly token: string) {}

  private async request<T>(
    endpoint: string,
    options: {
      method?: string;
      body?: unknown;
      headers?: Record<string, string>;
    } = {},
  ): Promise<T> {
    const url = endpoint.startsWith("https://") ? endpoint : `https://api.github.com${endpoint}`;
    const response = await fetch(url, {
      method: options.method ?? "GET",
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: "application/vnd.github.v3+json",
        "User-Agent": "Viper-Pro/1.0",
        ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...options.headers,
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });

    if (!response.ok) {
      const text = await response.text();
      let errorMsg = `GitHub API HTTP ${response.status}`;
      try {
        const json = JSON.parse(text) as { message?: string };
        if (json.message) errorMsg = `${json.message} (HTTP ${response.status})`;
      } catch {
        // ignore
      }
      throw new Error(errorMsg);
    }

    if (response.status === 204) {
      return {} as T;
    }

    return (await response.json()) as T;
  }

  async listRepos(limit = 100): Promise<GitHubRepoSummary[]> {
    const repos = await this.request<Record<string, unknown>[]>(
      `/user/repos?sort=updated&per_page=${Math.min(limit, 100)}&affiliation=owner,collaborator`,
    );
    return repos.map(toRepo);
  }

  async listBranches(owner: string, repo: string): Promise<GitHubBranchSummary[]> {
    const branches = await this.request<Record<string, unknown>[]>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?per_page=100`,
    );
    return branches.map(toBranch);
  }

  async getContent(
    owner: string,
    repo: string,
    path = "",
    ref?: string,
  ): Promise<GitHubFileItem | GitHubFileItem[]> {
    const encodedPath = path
      .split("/")
      .map((seg) => encodeURIComponent(seg))
      .join("/");
    const query = ref ? `?ref=${encodeURIComponent(ref)}` : "";
    const raw = await this.request<Record<string, unknown> | Record<string, unknown>[]>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}${query}`,
    );

    return Array.isArray(raw) ? raw.map(toFileListing) : toFile(raw);
  }

  async putContent(params: {
    owner: string;
    repo: string;
    path: string;
    message: string;
    content: string;
    branch?: string;
    sha?: string;
  }): Promise<{ content: GitHubFileItem; commit: { sha: string; html_url?: string } }> {
    const encodedPath = params.path
      .split("/")
      .map((seg) => encodeURIComponent(seg))
      .join("/");
    const base64Content = Buffer.from(params.content, "utf8").toString("base64");

    const body: Record<string, unknown> = {
      message: params.message,
      content: base64Content,
      ...(params.branch ? { branch: params.branch } : {}),
      ...(params.sha ? { sha: params.sha } : {}),
    };

    const res = await this.request<{
      content: Record<string, unknown>;
      commit: { sha: string; html_url?: string };
    }>(`/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/contents/${encodedPath}`, {
      method: "PUT",
      body,
    });

    const fileRes: GitHubFileItem = {
      name: String(res.content["name"]),
      path: String(res.content["path"]),
      sha: String(res.content["sha"]),
      size: Number(res.content["size"] || 0),
      type: "file",
    };

    return {
      content: fileRes,
      commit: {
        sha: res.commit.sha,
        ...(res.commit.html_url ? { html_url: res.commit.html_url } : {}),
      },
    };
  }

  async deleteContent(params: {
    owner: string;
    repo: string;
    path: string;
    message: string;
    sha: string;
    branch?: string;
  }): Promise<{ commit: { sha: string } }> {
    const encodedPath = params.path
      .split("/")
      .map((seg) => encodeURIComponent(seg))
      .join("/");
    const body: Record<string, unknown> = {
      message: params.message,
      sha: params.sha,
      ...(params.branch ? { branch: params.branch } : {}),
    };

    return this.request<{ commit: { sha: string } }>(
      `/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/contents/${encodedPath}`,
      { method: "DELETE", body },
    );
  }

  async createBranch(owner: string, repo: string, branchName: string, fromBranch = "main"): Promise<{ ref: string; sha: string }> {
    // 1. Get SHA of fromBranch
    const branchInfo = await this.request<{ object: { sha: string } }>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeURIComponent(fromBranch)}`,
    );
    const sha = branchInfo.object.sha;

    // 2. Create ref
    const created = await this.request<{ ref: string; object: { sha: string } }>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/refs`,
      {
        method: "POST",
        body: {
          ref: `refs/heads/${branchName}`,
          sha,
        },
      },
    );

    return { ref: created.ref, sha: created.object.sha };
  }

  async listPullRequests(owner: string, repo: string, state = "open"): Promise<GitHubPRSummary[]> {
    const prs = await this.request<Record<string, unknown>[]>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls?state=${encodeURIComponent(state)}&per_page=50`,
    );
    return prs.map(toPull);
  }

  async createPullRequest(params: {
    owner: string;
    repo: string;
    title: string;
    head: string;
    base: string;
    body?: string;
  }): Promise<GitHubPRSummary> {
    const pr = await this.request<Record<string, unknown>>(
      `/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/pulls`,
      {
        method: "POST",
        body: {
          title: params.title,
          head: params.head,
          base: params.base,
          ...(params.body ? { body: params.body } : {}),
        },
      },
    );

    return toPull(pr);
  }

  async listIssues(owner: string, repo: string, state = "open"): Promise<GitHubIssueSummary[]> {
    const issues = await this.request<Record<string, unknown>[]>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues?state=${encodeURIComponent(state)}&per_page=50`,
    );
    // GitHub's issues endpoint also returns pull requests; drop them.
    return issues.filter((iss) => !iss["pull_request"]).map(toIssue);
  }

  async createIssue(params: {
    owner: string;
    repo: string;
    title: string;
    body?: string;
  }): Promise<GitHubIssueSummary> {
    const iss = await this.request<Record<string, unknown>>(
      `/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/issues`,
      {
        method: "POST",
        body: {
          title: params.title,
          ...(params.body ? { body: params.body } : {}),
        },
      },
    );

    return toIssue(iss);
  }
}
