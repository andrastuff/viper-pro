import path from "node:path";
import { appRoot } from "./app-root.js";

const SAFE_PROFILE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

export interface ViperProfilePaths {
  readonly profile: string;
  readonly homeDir: string;
  readonly stateDir: string;
  readonly dataDir: string;
  readonly skillsDir: string;
  readonly logsDir: string;
}

/** Extracts `--profile <name>` or `--profile=<name>` from CLI arguments. */
export function parseProfileFlag(argv: readonly string[]): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith("--profile=")) return arg.slice("--profile=".length).trim() || undefined;
    if (arg === "--profile" && argv[i + 1]) return argv[i + 1]!.trim() || undefined;
  }
  return undefined;
}

/**
 * Resolves isolated Viper home directories for `--profile <name>`, `VIPER_PROFILE`,
 * or `VIPER_HOME`, keeping DB, state, skills, and logs separate between work/personal profiles.
 */
export function resolveProfileHome(options?: {
  readonly argv?: readonly string[];
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly workspaceRoot?: string;
}): ViperProfilePaths {
  const env = options?.env ?? process.env;
  const argv = options?.argv ?? process.argv.slice(2);
  const rawProfile = parseProfileFlag(argv) ?? env.VIPER_PROFILE?.trim();
  const explicitHome = env.VIPER_HOME?.trim();

  if (rawProfile && !SAFE_PROFILE.test(rawProfile)) {
    throw new Error(`Invalid profile name '${rawProfile}'. Use lowercase alphanumeric, '-' or '_' (max 32 chars).`);
  }

  const root = options?.workspaceRoot ? path.resolve(options.workspaceRoot) : appRoot(env);
  const baseHome = explicitHome ? path.resolve(explicitHome) : path.join(root, ".viper");
  const profile = rawProfile || "default";
  const homeDir = rawProfile ? path.join(baseHome, "profiles", rawProfile) : baseHome;

  return {
    profile,
    homeDir,
    stateDir: path.join(homeDir, "state"),
    dataDir: path.join(homeDir, "data"),
    skillsDir: path.join(homeDir, "skills"),
    logsDir: path.join(homeDir, "logs"),
  };
}
