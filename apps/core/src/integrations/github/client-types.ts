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
