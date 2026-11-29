export interface GitHubRepoSummary {
  readonly id: number;
  readonly name: string;
  readonly full_name: string;
  readonly private: boolean;
  readonly html_url: string;
  readonly description?: string;
  readonly fork: boolean;
  readonly default_branch: string;
  readonly stargazers_count: number;
  readonly open_issues_count: number;
  readonly updated_at: string;
}

export interface GitHubFileItem {
  readonly name: string;
  readonly path: string;
  readonly sha: string;
  readonly size: number;
  readonly type: "file" | "dir" | "symlink" | "submodule";
  readonly content?: string;
  readonly encoding?: string;
}

export interface GitHubBranchSummary {
  readonly name: string;
  readonly commit: {
    readonly sha: string;
    readonly url: string;
  };
  readonly protected?: boolean;
}

export interface GitHubPRSummary {
  readonly id: number;
  readonly number: number;
  readonly title: string;
  readonly state: string;
  readonly html_url: string;
  readonly created_at: string;
  readonly user?: {
    readonly login: string;
    readonly avatar_url?: string;
  };
}

export interface GitHubIssueSummary {
  readonly id: number;
  readonly number: number;
  readonly title: string;
  readonly state: string;
  readonly html_url: string;
  readonly created_at: string;
  readonly user?: {
    readonly login: string;
    readonly avatar_url?: string;
  };
}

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
    return repos.map((r) => {
      const item: GitHubRepoSummary = {
        id: Number(r["id"]),
        name: String(r["name"]),
        full_name: String(r["full_name"]),
        private: Boolean(r["private"]),
        html_url: String(r["html_url"]),
        fork: Boolean(r["fork"]),
        default_branch: String(r["default_branch"] || "main"),
        stargazers_count: Number(r["stargazers_count"] || 0),
        open_issues_count: Number(r["open_issues_count"] || 0),
        updated_at: String(r["updated_at"] || ""),
        ...(typeof r["description"] === "string" ? { description: r["description"] } : {}),
      };
      return item;
    });
  }

  async listBranches(owner: string, repo: string): Promise<GitHubBranchSummary[]> {
    const branches = await this.request<Record<string, unknown>[]>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?per_page=100`,
    );
    return branches.map((b) => {
      const commit = (b["commit"] ?? {}) as Record<string, string>;
      const branch: GitHubBranchSummary = {
        name: String(b["name"]),
        commit: {
          sha: String(commit["sha"] || ""),
          url: String(commit["url"] || ""),
        },
        ...(typeof b["protected"] === "boolean" ? { protected: b["protected"] } : {}),
      };
      return branch;
    });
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

    if (Array.isArray(raw)) {
      return raw.map((item) => {
        const res: GitHubFileItem = {
          name: String(item["name"]),
          path: String(item["path"]),
          sha: String(item["sha"]),
          size: Number(item["size"] || 0),
          type: item["type"] as GitHubFileItem["type"],
        };
        return res;
      });
    }

    let decodedContent: string | undefined;
    if (typeof raw["content"] === "string" && raw["encoding"] === "base64") {
      decodedContent = Buffer.from(raw["content"].replace(/\n/g, ""), "base64").toString("utf8");
    }

    const single: GitHubFileItem = {
      name: String(raw["name"]),
      path: String(raw["path"]),
      sha: String(raw["sha"]),
      size: Number(raw["size"] || 0),
      type: raw["type"] as GitHubFileItem["type"],
      ...(decodedContent !== undefined ? { content: decodedContent } : {}),
      ...(typeof raw["encoding"] === "string" ? { encoding: raw["encoding"] } : {}),
    };
    return single;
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
    return prs.map((pr) => {
      const userObj = pr["user"] as Record<string, string> | undefined;
      const item: GitHubPRSummary = {
        id: Number(pr["id"]),
        number: Number(pr["number"]),
        title: String(pr["title"]),
        state: String(pr["state"]),
        html_url: String(pr["html_url"]),
        created_at: String(pr["created_at"]),
        ...(userObj ? {
          user: {
            login: String(userObj["login"] || ""),
            ...(userObj["avatar_url"] ? { avatar_url: userObj["avatar_url"] } : {}),
          },
        } : {}),
      };
      return item;
    });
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

    const userObj = pr["user"] as Record<string, string> | undefined;
    return {
      id: Number(pr["id"]),
      number: Number(pr["number"]),
      title: String(pr["title"]),
      state: String(pr["state"]),
      html_url: String(pr["html_url"]),
      created_at: String(pr["created_at"]),
      ...(userObj ? {
        user: {
          login: String(userObj["login"] || ""),
          ...(userObj["avatar_url"] ? { avatar_url: userObj["avatar_url"] } : {}),
        },
      } : {}),
    };
  }

  async listIssues(owner: string, repo: string, state = "open"): Promise<GitHubIssueSummary[]> {
    const issues = await this.request<Record<string, unknown>[]>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues?state=${encodeURIComponent(state)}&per_page=50`,
    );
    return issues
      .filter((iss) => !iss["pull_request"]) // filter out PRs which GitHub includes in issues endpoint
      .map((iss) => {
        const userObj = iss["user"] as Record<string, string> | undefined;
        const item: GitHubIssueSummary = {
          id: Number(iss["id"]),
          number: Number(iss["number"]),
          title: String(iss["title"]),
          state: String(iss["state"]),
          html_url: String(iss["html_url"]),
          created_at: String(iss["created_at"]),
          ...(userObj ? {
            user: {
              login: String(userObj["login"] || ""),
              ...(userObj["avatar_url"] ? { avatar_url: userObj["avatar_url"] } : {}),
            },
          } : {}),
        };
        return item;
      });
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

    const userObj = iss["user"] as Record<string, string> | undefined;
    return {
      id: Number(iss["id"]),
      number: Number(iss["number"]),
      title: String(iss["title"]),
      state: String(iss["state"]),
      html_url: String(iss["html_url"]),
      created_at: String(iss["created_at"]),
      ...(userObj ? {
        user: {
          login: String(userObj["login"] || ""),
          ...(userObj["avatar_url"] ? { avatar_url: userObj["avatar_url"] } : {}),
        },
      } : {}),
    };
  }
}
