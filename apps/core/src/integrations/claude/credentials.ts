import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { exchangeClaudeAuthCode, refreshClaudeToken } from "./oauth.js";

export { exchangeClaudeAuthCode, generateClaudeAuthUrl, refreshClaudeToken } from "./oauth.js";
import { SecretBox } from "../../auth/crypto.js";
import { newerSystemTokens, SYNC_MS, systemCredentialsFile, writeBackTokens } from "./system-sync.js";

export type ClaudeAuthMode = "claude_pro" | "api_key";

export interface ClaudeCredentialsData {
  readonly accessToken: string;
  readonly refreshToken?: string | undefined;
  readonly expiresAt?: number | undefined;
  readonly subscriptionType?: string | undefined;
  readonly rateLimitTier?: string | undefined;
  readonly source: "keychain" | "file" | "manual";
  readonly authMode?: ClaudeAuthMode | undefined;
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

function parseAuthMode(value: unknown): ClaudeAuthMode {
  return value === "api_key" ? "api_key" : "claude_pro";
}

function parseCredSource(value: unknown, fallback: "keychain" | "file" | "manual") {
  return value === "keychain" || value === "file" || value === "manual" ? value : fallback;
}

function optionalStr(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function extractOAuth(data: Record<string, unknown> | null, fallbackSource: "keychain" | "file" | "manual"): ClaudeCredentialsData | null {
  if (!data) return null;
  const oauth = (data.claudeAiOauth && typeof data.claudeAiOauth === "object" ? data.claudeAiOauth : data) as Record<string, unknown>;
  const accessToken = typeof oauth.accessToken === "string" ? oauth.accessToken.trim() : "";
  if (!accessToken) return null;
  return {
    accessToken,
    refreshToken: optionalStr(oauth.refreshToken),
    expiresAt: typeof oauth.expiresAt === "number" ? oauth.expiresAt : undefined,
    subscriptionType: optionalStr(oauth.subscriptionType),
    rateLimitTier: optionalStr(oauth.rateLimitTier),
    source: parseCredSource(oauth.source, fallbackSource),
    authMode: parseAuthMode(oauth.authMode),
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

/**
 * The deployment secret that seals other secrets at rest, derived exactly like auth/bootstrap.ts does for the model API
 * keys: VIPER_SECRET_KEY as text, else the bytes of the hex VIPER_CURSOR_SECRET (config/env.ts decodes it the same way).
 */
function deploymentSecret(env: NodeJS.ProcessEnv = process.env): string | Uint8Array | null {
  const key = env.VIPER_SECRET_KEY?.trim();
  if (key) return key;
  const cursor = env.VIPER_CURSOR_SECRET?.trim() ?? "";
  return /^(?:[a-fA-F0-9]{2}){32,256}$/.test(cursor) ? Uint8Array.from(Buffer.from(cursor, "hex")) : null;
}

export interface ClaudeCredentialsOptions {
  /** Seals the tokens on disk. Default: VIPER_SECRET_KEY, else VIPER_CURSOR_SECRET; null stores clear text. */
  readonly secret?: string | Uint8Array | null;
  /** The shared Claude login file (tests point it elsewhere). */
  readonly systemFile?: string;
}

export class ClaudeCredentialsManager {
  private current: ClaudeCredentialsData | null = null;
  /** The refresh in flight: parallel requests near expiry wait for it instead of each rotating the refresh token. */
  private refreshing: Promise<void> | null = null;
  private pendingStorage: Promise<void> = Promise.resolve();
  private readonly stateFile: string;
  private readonly box: SecretBox | null;
  private readonly systemFile: string;
  private lastSync = 0;

  constructor(workspaceRoot: string, options: ClaudeCredentialsOptions = {}) {
    this.stateFile = path.join(workspaceRoot, ".viper", "state", "claude-pro.json");
    const secret = options.secret === undefined ? deploymentSecret() : options.secret;
    this.box = secret ? new SecretBox(secret) : null;
    this.systemFile = options.systemFile ?? systemCredentialsFile();
  }

  /** A login copied from the shared file follows it: a newer token written there by another Claude app is adopted. */
  private async adoptSystem(force = false): Promise<void> {
    const creds = this.current;
    if (creds?.source !== "file" || (!force && Date.now() - this.lastSync < SYNC_MS)) return;
    this.lastSync = Date.now();
    const newer = await newerSystemTokens(creds, this.systemFile);
    if (newer && this.current === creds) await this.saveCreds({ ...creds, ...newer });
  }

  public async init(): Promise<ClaudeCredentialsData | null> {
    let raw: string;
    try { raw = await fs.readFile(this.stateFile, "utf8"); } catch { return null; } // no saved login
    const stored = parseRawJson(raw);
    const sealed = typeof stored?.sealed === "string" ? stored.sealed : null;
    let data = stored;
    if (sealed) {
      try {
        if (!this.box) throw new Error("no deployment secret");
        data = parseRawJson(this.box.open(sealed));
      } catch {
        // A changed VIPER_SECRET_KEY/VIPER_CURSOR_SECRET: report disconnected, keep the file (the old secret restores it).
        console.error(JSON.stringify({ event: "claude_pro_credentials_unreadable",
          hint: "VIPER_SECRET_KEY/VIPER_CURSOR_SECRET changed or missing; connect Claude Pro again" }));
        return null;
      }
    }
    const parsed = extractOAuth(data, "manual");
    if (!parsed) return null;
    this.current = parsed;
    if (!sealed && this.box) await this.persist(parsed); // a clear-text file from an older version is sealed at once
    return parsed;
  }

  public getCredentials(): ClaudeCredentialsData | null {
    return this.current;
  }

  /**
   * The access token, refreshed shortly before it expires. Returns null for a token that has expired and could not be
   * refreshed: sending it only produced an unexplained 401 from Anthropic.
   */
  public async getToken(): Promise<string | null> {
    if (!this.current) return null;
    await this.adoptSystem();
    if (this.current && this.needsRefresh(this.current)) {
      this.refreshing ??= this.refresh().finally(() => { this.refreshing = null; });
      await this.refreshing;
    }
    const creds = this.current;
    if (!creds) return null; // disconnected while the refresh ran
    return creds.expiresAt && Date.now() >= creds.expiresAt ? null : creds.accessToken;
  }

  private needsRefresh(creds: ClaudeCredentialsData): boolean {
    return Boolean(creds.expiresAt && creds.refreshToken && Date.now() > creds.expiresAt - 60_000);
  }

  private async refresh(): Promise<void> {
    const before = this.current;
    if (!before?.refreshToken) return;
    const refreshed = await refreshClaudeToken(before.refreshToken);
    // Failed: usually another Claude app already rotated the token family; its newer token is in the shared file.
    if (!refreshed) return this.adoptSystem(true);
    if (this.current !== before) return; // disconnected/replaced meanwhile
    // Only what the token endpoint actually returned replaces our values: a response without refresh_token keeps the
    // current one (before, it was erased, so the next expiry could not be refreshed), and the source and plan of the
    // original login are kept instead of being reset to "manual"/"pro".
    await this.saveCreds({
      ...before,
      accessToken: refreshed.accessToken,
      expiresAt: refreshed.expiresAt,
      ...(refreshed.refreshToken ? { refreshToken: refreshed.refreshToken } : {}),
    });
    if (before.source === "file") await writeBackTokens(before.refreshToken, refreshed, this.systemFile);
  }

  public async connectFromSystem(preferredMode: ClaudeAuthMode = "claude_pro"): Promise<ClaudeCredentialsData | null> {
    const creds = readFromKeychain() ?? (await readFromFile());
    return creds ? this.saveCreds({ ...creds, authMode: preferredMode }) : null;
  }

  public async connectManual(input: string, preferredMode: ClaudeAuthMode = "claude_pro"): Promise<ClaudeCredentialsData> {
    const trimmed = input.trim();
    if (trimmed.length < 8) {
      throw new Error("Token atau kode otorisasi Claude tidak valid (terlalu pendek).");
    }
    if (trimmed.includes("#")) {
      const exchanged = await exchangeClaudeAuthCode(trimmed);
      if (!exchanged) {
        throw new Error("Gagal menukarkan kode otorisasi Claude. Pastikan Anda menyalin kode terbaru dari Claude.ai.");
      }
      return this.saveCreds({ ...exchanged, authMode: preferredMode });
    }
    return this.saveCreds({ accessToken: trimmed, source: "manual", subscriptionType: "pro", authMode: preferredMode });
  }

  public async setAuthMode(mode: ClaudeAuthMode): Promise<ClaudeCredentialsData | null> {
    return this.current ? this.saveCreds({ ...this.current, authMode: mode }) : null;
  }

  private async saveCreds(creds: ClaudeCredentialsData): Promise<ClaudeCredentialsData> {
    this.current = creds;
    await this.queueStorage(() => this.persist(creds));
    return creds;
  }

  public async disconnect(): Promise<void> {
    this.current = null;
    await this.queueStorage(async () => {
      try { await fs.unlink(this.stateFile); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    });
  }

  private queueStorage(operation: () => Promise<void>): Promise<void> {
    const pending = this.pendingStorage.then(operation);
    this.pendingStorage = pending.catch(() => undefined);
    return pending;
  }

  /**
   * Access and refresh tokens are as good as a password for the subscription: sealed with the deployment secret like
   * the model API keys, written to a temporary file and renamed so a crash never leaves half a token behind.
   */
  private async persist(creds: ClaudeCredentialsData): Promise<void> {
    const body = this.box ? JSON.stringify({ sealed: this.box.seal(JSON.stringify(creds)) }) : JSON.stringify(creds, null, 2);
    const temp = `${this.stateFile}.${process.pid}.tmp`;
    try {
      await fs.mkdir(path.dirname(this.stateFile), { recursive: true });
      await fs.writeFile(temp, body, { encoding: "utf8", mode: 0o600 });
      await fs.rename(temp, this.stateFile);
    } catch (error) {
      await fs.rm(temp, { force: true }).catch(() => undefined);
      // Non-fatal (the login still works until restart), but no longer silent.
      console.error(JSON.stringify({ event: "claude_pro_credentials_not_saved", error: error instanceof Error ? error.message : String(error) }));
    }
  }
}
