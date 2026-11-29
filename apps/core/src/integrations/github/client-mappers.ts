import type { GitHubBranchSummary, GitHubFileItem, GitHubIssueSummary, GitHubPRSummary, GitHubRepoSummary } from "./client-types.js";

/** Raw objects from GitHub's REST API, narrowed field by field (a missing or mistyped field gets a safe default). */
type Raw = Record<string, unknown>;

export function toRepo(r: Raw): GitHubRepoSummary {
  return {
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
}

export function toBranch(b: Raw): GitHubBranchSummary {
  const commit = (b["commit"] ?? {}) as Record<string, string>;
  return {
    name: String(b["name"]),
    commit: { sha: String(commit["sha"] || ""), url: String(commit["url"] || "") },
    ...(typeof b["protected"] === "boolean" ? { protected: b["protected"] } : {}),
  };
}

/** A directory entry (no content). */
export function toFileListing(item: Raw): GitHubFileItem {
  return {
    name: String(item["name"]),
    path: String(item["path"]),
    sha: String(item["sha"]),
    size: Number(item["size"] || 0),
    type: item["type"] as GitHubFileItem["type"],
  };
}

/** One file: base64 content is decoded to text; other encodings are only reported. */
export function toFile(raw: Raw): GitHubFileItem {
  const decoded = typeof raw["content"] === "string" && raw["encoding"] === "base64"
    ? Buffer.from(raw["content"].replace(/\n/g, ""), "base64").toString("utf8")
    : undefined;
  return {
    ...toFileListing(raw),
    ...(decoded !== undefined ? { content: decoded } : {}),
    ...(typeof raw["encoding"] === "string" ? { encoding: raw["encoding"] } : {}),
  };
}

function userOf(raw: Raw) {
  const userObj = raw["user"] as Record<string, string> | undefined;
  if (!userObj) return {};
  return { user: { login: String(userObj["login"] || ""), ...(userObj["avatar_url"] ? { avatar_url: userObj["avatar_url"] } : {}) } };
}

/** Pull requests and issues share one summary shape. */
function summaryOf(raw: Raw) {
  return {
    id: Number(raw["id"]),
    number: Number(raw["number"]),
    title: String(raw["title"]),
    state: String(raw["state"]),
    html_url: String(raw["html_url"]),
    created_at: String(raw["created_at"]),
    ...userOf(raw),
  };
}

export const toPull = (raw: Raw): GitHubPRSummary => summaryOf(raw);
export const toIssue = (raw: Raw): GitHubIssueSummary => summaryOf(raw);
