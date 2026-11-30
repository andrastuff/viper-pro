import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ClaudeCredentialsData } from "./credentials.js";

/**
 * Claude Pro login shared with the other Claude apps on this machine (~/.claude/.credentials.json, e.g. Claude Code).
 * Anthropic rotates the refresh token on every refresh, so two copies that refresh independently break each other:
 * measured 2026-11-30, the system file was refreshed at 08:50 UTC by another app and Viper's next calls (08:59) got 401
 * until it was reconnected by hand. The fix keeps ONE token family:
 * - before using its token, Viper adopts the system file's token when it is newer (checked at most every SYNC_MS);
 * - when Viper refreshes, it writes the new tokens back to the file, but only if the file still holds the refresh
 *   token Viper used (so a newer login made by the other app is never overwritten). Only the three token fields change.
 */
export const SYNC_MS = 5_000;

export function systemCredentialsFile(): string {
  return path.join(os.homedir(), ".claude", ".credentials.json");
}

type OAuthRecord = Record<string, unknown>;

async function readOAuth(file: string): Promise<{ root: Record<string, unknown>; oauth: OAuthRecord } | undefined> {
  try {
    const root = JSON.parse(await fs.readFile(file, "utf8")) as Record<string, unknown>;
    const oauth = root.claudeAiOauth;
    return oauth && typeof oauth === "object" ? { root, oauth: oauth as OAuthRecord } : undefined;
  } catch {
    return undefined;
  }
}

/** The system file's tokens when they differ from `current` and do not expire earlier; undefined otherwise. */
export async function newerSystemTokens(current: ClaudeCredentialsData, file = systemCredentialsFile()):
  Promise<Pick<ClaudeCredentialsData, "accessToken" | "refreshToken" | "expiresAt"> | undefined> {
  const found = await readOAuth(file);
  const tokens = found ? tokensOf(found.oauth) : undefined;
  if (!tokens || tokens.accessToken === current.accessToken) return undefined;
  return (tokens.expiresAt ?? 0) < (current.expiresAt ?? 0) ? undefined : tokens;
}

function tokensOf(oauth: OAuthRecord): Pick<ClaudeCredentialsData, "accessToken" | "refreshToken" | "expiresAt"> | undefined {
  const accessToken = typeof oauth.accessToken === "string" ? oauth.accessToken.trim() : "";
  if (!accessToken) return undefined;
  return { accessToken, refreshToken: typeof oauth.refreshToken === "string" ? oauth.refreshToken : undefined,
    expiresAt: typeof oauth.expiresAt === "number" ? oauth.expiresAt : undefined };
}

/** Writes Viper's refreshed tokens to the system file if it still holds `usedRefreshToken`. Returns whether it wrote. */
export async function writeBackTokens(usedRefreshToken: string, next: Pick<ClaudeCredentialsData, "accessToken" | "refreshToken" | "expiresAt">,
  file = systemCredentialsFile()): Promise<boolean> {
  const found = await readOAuth(file);
  if (!found || found.oauth.refreshToken !== usedRefreshToken) return false;
  const oauth = { ...found.oauth, accessToken: next.accessToken, ...(next.refreshToken ? { refreshToken: next.refreshToken } : {}),
    ...(next.expiresAt ? { expiresAt: next.expiresAt } : {}) };
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    await fs.writeFile(temporary, JSON.stringify({ ...found.root, claudeAiOauth: oauth }), { encoding: "utf8", mode: 0o600 });
    await fs.rename(temporary, file);
    return true;
  } catch {
    await fs.rm(temporary, { force: true }).catch(() => undefined);
    return false;
  }
}
