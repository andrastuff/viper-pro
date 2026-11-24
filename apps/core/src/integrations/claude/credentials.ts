import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export interface ClaudeCredentialsData {
  readonly accessToken: string;
  readonly refreshToken?: string | undefined;
  readonly expiresAt?: number | undefined;
  readonly subscriptionType?: string | undefined;
  readonly rateLimitTier?: string | undefined;
  readonly source: "keychain" | "file" | "manual";
}

export interface ClaudeDetection {
  readonly detected: boolean;
  readonly source?: "keychain" | "file" | undefined;
  readonly subscriptionType?: string | undefined;
  readonly rateLimitTier?: string | undefined;
  readonly expiresAt?: number | undefined;
}

const OAUTH_CLIENT_ID = "9d1c250a-e61b-44d9-88ed-5944d1962f5e";
const OAUTH_REDIRECT_URI = "https://console.anthropic.com/oauth/code/callback";
const OAUTH_SCOPES = "org:create_api_key user:profile user:inference";
const TOKEN_ENDPOINTS = [
  "https://platform.claude.com/v1/oauth/token",
  "https://console.anthropic.com/v1/oauth/token",
];
const TOKEN_USER_AGENT = "axios/1.7.9";

function parseRawJson(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function extractOAuth(data: Record<string, unknown> | null, source: "keychain" | "file" | "manual"): ClaudeCredentialsData | null {
  if (!data) return null;
  const oauth = (data.claudeAiOauth && typeof data.claudeAiOauth === "object" ? data.claudeAiOauth : data) as Record<string, unknown>;
  const accessToken = typeof oauth.accessToken === "string" ? oauth.accessToken.trim() : "";
  if (!accessToken) return null;
  return {
    accessToken,
    refreshToken: typeof oauth.refreshToken === "string" ? oauth.refreshToken : undefined,
    expiresAt: typeof oauth.expiresAt === "number" ? oauth.expiresAt : undefined,
    subscriptionType: typeof oauth.subscriptionType === "string" ? oauth.subscriptionType : undefined,
    rateLimitTier: typeof oauth.rateLimitTier === "string" ? oauth.rateLimitTier : undefined,
    source,
  };
}

export function readFromKeychain(): ClaudeCredentialsData | null {
  if (process.platform !== "darwin") return null;
  try {
    const raw = execFileSync("security", ["find-generic-password", "-s", "Claude Code-credentials", "-w"], {
      stdio: ["ignore", "pipe", "ignore"],
      encoding: "utf8",
      timeout: 5000,
    }).trim();
    return extractOAuth(parseRawJson(raw), "keychain");
  } catch {
    return null;
  }
}

export async function readFromFile(): Promise<ClaudeCredentialsData | null> {
  try {
    const filePath = path.join(os.homedir(), ".claude", ".credentials.json");
    const raw = await fs.readFile(filePath, "utf8");
    return extractOAuth(parseRawJson(raw), "file");
  } catch {
    return null;
  }
}

export async function detectSystemClaude(): Promise<ClaudeDetection> {
  const kc = readFromKeychain();
  if (kc) {
    return {
      detected: true,
      source: "keychain",
      subscriptionType: kc.subscriptionType,
      rateLimitTier: kc.rateLimitTier,
      expiresAt: kc.expiresAt,
    };
  }
  const file = await readFromFile();
  if (file) {
    return {
      detected: true,
      source: "file",
      subscriptionType: file.subscriptionType,
      rateLimitTier: file.rateLimitTier,
      expiresAt: file.expiresAt,
    };
  }
  return { detected: false };
}

const pkceStore = new Map<string, { readonly verifier: string; readonly expiresAt: number }>();

export function generateClaudeAuthUrl(): string {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const state = crypto.randomBytes(32).toString("base64url");
  pkceStore.set(state, { verifier, expiresAt: Date.now() + 600_000 });

  const params = new URLSearchParams({
    code: "true",
    client_id: OAUTH_CLIENT_ID,
    response_type: "code",
    redirect_uri: OAUTH_REDIRECT_URI,
    scope: OAUTH_SCOPES,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
  });
  return `https://claude.ai/oauth/authorize?${params.toString()}`;
}

async function requestToken(payload: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  for (const endpoint of TOKEN_ENDPOINTS) {
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": TOKEN_USER_AGENT },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(12000),
      });
      if (res.ok) return (await res.json()) as Record<string, unknown>;
    } catch {
      // Continue to next endpoint
    }
  }
  return null;
}

function isDirectToken(str: string): boolean {
  return str.startsWith("sk-ant-") || str.startsWith("ey") || str.startsWith("cc-");
}

function parseCodeParts(raw: string) {
  const parts = raw.split("#");
  return { code: parts[0] || "", state: parts[1] || "" };
}

function normalizeTokenResult(data: Record<string, unknown> | null): ClaudeCredentialsData | null {
  if (!data || typeof data.access_token !== "string" || !data.access_token) return null;
  const refreshToken = typeof data.refresh_token === "string" ? data.refresh_token : undefined;
  const expiresIn = typeof data.expires_in === "number" ? data.expires_in : 3600;
  return {
    accessToken: data.access_token,
    refreshToken,
    expiresAt: Date.now() + expiresIn * 1000,
    source: "manual",
    subscriptionType: "pro",
  };
}

export async function exchangeClaudeAuthCode(rawInput: string): Promise<ClaudeCredentialsData | null> {
  const trimmed = rawInput.trim();
  if (isDirectToken(trimmed)) {
    return { accessToken: trimmed, source: "manual", subscriptionType: "pro" };
  }
  const { code, state } = parseCodeParts(trimmed);
  const stored = pkceStore.get(state);
  const payload: Record<string, unknown> = {
    grant_type: "authorization_code",
    client_id: OAUTH_CLIENT_ID,
    code,
    state,
    redirect_uri: OAUTH_REDIRECT_URI,
    ...(stored?.verifier ? { code_verifier: stored.verifier } : {}),
  };
  return normalizeTokenResult(await requestToken(payload));
}

export async function refreshClaudeToken(refreshToken: string): Promise<ClaudeCredentialsData | null> {
  if (!refreshToken) return null;
  return normalizeTokenResult(await requestToken({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: OAUTH_CLIENT_ID,
  }));
}

export class ClaudeCredentialsManager {
  private current: ClaudeCredentialsData | null = null;
  private readonly stateFile: string;

  constructor(workspaceRoot: string) {
    this.stateFile = path.join(workspaceRoot, ".viper", "state", "claude-pro.json");
  }

  public async init(): Promise<ClaudeCredentialsData | null> {
    try {
      const raw = await fs.readFile(this.stateFile, "utf8");
      const parsed = extractOAuth(parseRawJson(raw), "manual");
      if (parsed) {
        this.current = parsed;
        return parsed;
      }
    } catch {
      // No saved state
    }
    return null;
  }

  public getCredentials(): ClaudeCredentialsData | null {
    return this.current;
  }

  public async getToken(): Promise<string | null> {
    if (!this.current) return null;
    const now = Date.now();
    if (this.current.expiresAt && now > this.current.expiresAt - 60_000 && this.current.refreshToken) {
      const refreshed = await refreshClaudeToken(this.current.refreshToken);
      if (refreshed) {
        this.current = { ...this.current, ...refreshed };
        await this.persist(this.current);
      }
    }
    return this.current.accessToken;
  }

  public async connectFromSystem(): Promise<ClaudeCredentialsData | null> {
    const creds = readFromKeychain() ?? (await readFromFile());
    if (!creds) return null;
    this.current = creds;
    await this.persist(creds);
    return creds;
  }

  public async connectManual(input: string): Promise<ClaudeCredentialsData> {
    const trimmed = input.trim();
    if (trimmed.includes("#")) {
      const exchanged = await exchangeClaudeAuthCode(trimmed);
      if (!exchanged) {
        throw new Error("Gagal menukarkan kode otorisasi Claude. Pastikan Anda menyalin kode terbaru dari Claude.ai.");
      }
      this.current = exchanged;
      await this.persist(exchanged);
      return exchanged;
    }
    const creds: ClaudeCredentialsData = {
      accessToken: trimmed,
      source: "manual",
      subscriptionType: "pro",
    };
    this.current = creds;
    await this.persist(creds);
    return creds;
  }

  public async disconnect(): Promise<void> {
    this.current = null;
    try {
      await fs.unlink(this.stateFile);
    } catch {
      // File may not exist
    }
  }

  private async persist(creds: ClaudeCredentialsData): Promise<void> {
    try {
      await fs.mkdir(path.dirname(this.stateFile), { recursive: true });
      await fs.writeFile(this.stateFile, JSON.stringify(creds, null, 2), "utf8");
    } catch {
      // Non-fatal if state cannot be saved
    }
  }
}
