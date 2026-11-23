import fs from "node:fs";
import path from "node:path";

/**
 * Viper's own root: where app-level data lives (.venv, .env, artifacts/, output/, .viper/). It is
 * VIPER_PRO_WORKSPACE_ROOT, the same value as config.workspaceRoot, never the process cwd. Today both are the repo
 * folder; after the monorepo move (PLAN-MONOREPO.md) core runs from apps/core while data stays at the repo root.
 */
export function appRoot(env: Readonly<Record<string, string | undefined>> = process.env): string {
  return path.resolve(env.VIPER_PRO_WORKSPACE_ROOT?.trim() || ".");
}

export function appPath(...parts: string[]): string { return path.join(appRoot(), ...parts); }

/** First existing candidate: the app root wins, the cwd is the fallback for a checkout that keeps data next to the code. */
export function firstExisting(relative: string): string | undefined {
  return [appPath(relative), path.resolve(relative)].find(candidate => fs.existsSync(candidate));
}

/** Python of the app's own .venv (skills and managed environments), when one exists. */
export function localVenvPython(): string | undefined {
  return firstExisting(path.join(".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python"));
}
