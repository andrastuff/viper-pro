import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { SecretBox } from "../../auth/crypto.js";
import type { AuthStore } from "../../auth/store.js";

const execFileAsync = promisify(execFile);

export interface GitHubUserProfile {
  readonly login: string;
  readonly id?: number;
  readonly name?: string;
  readonly avatar_url?: string;
  readonly html_url?: string;
  readonly public_repos?: number;
  readonly bio?: string;
}

export interface GitHubStoredCredentials {
  readonly token: string;
  readonly authType: "pat" | "gh_cli" | "oauth";
  readonly user: GitHubUserProfile;
  readonly scopes?: readonly string[];
  readonly connectedAt: string;
}

export interface GitHubConnectionStatus {
  readonly connected: boolean;
  readonly authType?: "pat" | "gh_cli" | "oauth";
  readonly user?: GitHubUserProfile;
  readonly scopes?: readonly string[];
  readonly connectedAt?: string;
  readonly localGhAvailable: boolean;
  readonly localGhUser?: string;
  /** The server has a GitHub OAuth App configured, so "Sign in with GitHub" works. */
  readonly oauthAvailable?: boolean;
}

// Setting keys allow only a-z 0-9 . _ - (database CHECK constraint), so no ":".
const SETTING_KEY = "github.credentials";

export class GitHubCredentials {
  constructor(
    private readonly store: Pick<AuthStore, "setting" | "saveSetting">,
    private readonly box: SecretBox,
  ) {}

  async get(): Promise<GitHubStoredCredentials | null> {
    try {
      const sealed = await this.store.setting(SETTING_KEY);
      if (!sealed) return null;
      const raw = this.box.open(sealed);
      return JSON.parse(raw) as GitHubStoredCredentials;
    } catch {
      return null;
    }
  }

  async getToken(): Promise<string | null> {
    const stored = await this.get();
    if (stored?.token) return stored.token;
    // Fallback: check environment variable GITHUB_TOKEN or GH_TOKEN
    const envToken = process.env["GITHUB_TOKEN"] || process.env["GH_TOKEN"];
    if (envToken) return envToken;
    return null;
  }

  async save(creds: GitHubStoredCredentials): Promise<void> {
    const sealed = this.box.seal(JSON.stringify(creds));
    await this.store.saveSetting(SETTING_KEY, sealed);
  }

  async delete(): Promise<void> {
    await this.store.saveSetting(SETTING_KEY, "");
  }

  async getStatus(): Promise<GitHubConnectionStatus> {
    const stored = await this.get();
    const localGh = await GitHubCredentials.detectLocalGh();

    if (stored) {
      const status: GitHubConnectionStatus = {
        connected: true,
        authType: stored.authType,
        user: stored.user,
        connectedAt: stored.connectedAt,
        localGhAvailable: localGh.available,
        ...(stored.scopes ? { scopes: stored.scopes } : {}),
        ...(localGh.user ? { localGhUser: localGh.user } : {}),
      };
      return status;
    }

    const status: GitHubConnectionStatus = {
      connected: false,
      localGhAvailable: localGh.available,
      ...(localGh.user ? { localGhUser: localGh.user } : {}),
    };
    return status;
  }

  static async detectLocalGh(): Promise<{ available: boolean; token?: string; user?: string }> {
    try {
      const { stdout: tokenOut } = await execFileAsync("gh", ["auth", "token"], { timeout: 3000 });
      const token = tokenOut.trim();
      if (!token) return { available: false };

      let user: string | undefined;
      try {
        const { stdout: statusOut } = await execFileAsync("gh", ["auth", "status"], { timeout: 3000 });
        const match = statusOut.match(/account\s+([A-Za-z0-9_-]+)/i);
        if (match && match[1]) user = match[1];
      } catch {
        // gh auth status might exit 1 if some warning, try parsing stdout/stderr
      }

      return {
        available: true,
        token,
        ...(user ? { user } : {}),
      };
    } catch {
      return { available: false };
    }
  }

  static async verifyToken(token: string): Promise<{
    ok: boolean;
    user?: GitHubUserProfile;
    scopes?: string[];
    error?: string;
  }> {
    try {
      const response = await fetch("https://api.github.com/user", {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github.v3+json",
          "User-Agent": "Viper-Pro/1.0",
        },
      });
      if (!response.ok) return { ok: false, error: await failureMessage(response) };
      const scopesHeader = response.headers.get("x-oauth-scopes");
      const scopes = scopesHeader ? scopesHeader.split(",").map((s) => s.trim()).filter(Boolean) : [];
      return { ok: true, user: profileFrom((await response.json()) as Record<string, unknown>), scopes };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }
}

/** GitHub's own message when the error body has one, else the HTTP status. */
async function failureMessage(response: Response): Promise<string> {
  const text = await response.text();
  let message = `GitHub API HTTP ${response.status}`;
  try {
    const json = JSON.parse(text) as { message?: string };
    if (json.message) message = json.message;
  } catch {
    // not JSON: keep the status text
  }
  return message;
}

/** The profile fields we keep; a field of the wrong type is left out. */
function profileFrom(data: Record<string, unknown>): GitHubUserProfile {
  const text = (key: string) => (typeof data[key] === "string" ? { [key]: data[key] as string } : {});
  const count = (key: string) => (typeof data[key] === "number" ? { [key]: data[key] as number } : {});
  return {
    login: String(data["login"] ?? ""),
    ...count("id"), ...text("name"), ...text("avatar_url"), ...text("html_url"), ...count("public_repos"), ...text("bio"),
  };
}
