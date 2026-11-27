import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { extractRefreshToken } from "./credentials.js";
import { extractOAuthClient } from "./oauth-client.js";

function statePaths(): string[] {
  const root = process.platform === "win32" ? process.env.APPDATA : process.platform === "darwin"
    ? path.join(os.homedir(), "Library", "Application Support") : path.join(os.homedir(), ".config");
  if (!root) return [];
  return ["Antigravity IDE", "Antigravity"].map(name => path.join(root, name, "User", "globalStorage", "state.vscdb"));
}

/** Reads only fixed local IDE paths. Caller must enforce explicit owner authorization first. */
export function readLocalIdeRefreshToken(): string {
  const tokens = new Set<string>();
  for (const file of statePaths()) {
    if (!existsSync(file)) continue;
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const row = db.prepare("SELECT value FROM ItemTable WHERE key=?").get("antigravityUnifiedStateSync.oauthToken");
      if (typeof row?.value === "string" && row.value) tokens.add(extractRefreshToken(row.value));
    } finally { db.close(); }
  }
  if (tokens.size !== 1) throw new Error("Antigravity IDE session is missing or ambiguous");
  return [...tokens][0]!;
}

/** Only the operator's fixed executable paths or explicit server configuration are considered. */
export async function readLocalOAuthClient() {
  const configured = process.env.VIPER_ANTIGRAVITY_BINARY?.trim();
  const local = process.env.LOCALAPPDATA;
  const macApps = process.platform === "darwin"
    ? ["Antigravity IDE", "Antigravity"].flatMap(name => ["/Applications", path.join(os.homedir(), "Applications")]
      .map(dir => path.join(dir, `${name}.app`, "Contents", "Resources", "app", "out", "main.js")))
    : [];
  const candidates = [configured, local ? path.join(local, "Programs", "antigravity", "resources", "bin", "language_server.exe") : undefined,
    local ? path.join(local, "agy", "bin", "agy.exe") : undefined, ...macApps].filter((item): item is string => Boolean(item));
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    const info = await stat(file);
    if (!info.isFile() || info.size > 256 * 1024 * 1024) continue;
    try { return extractOAuthClient(await readFile(file)); } catch { /* Try another installed official executable. */ }
  }
  throw new Error("Antigravity application client unavailable");
}
