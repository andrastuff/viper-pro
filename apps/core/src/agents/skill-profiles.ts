import fs from "node:fs";
import path from "node:path";
import { checkProfiles, type CustomProfile } from "./custom-profiles.js";

/**
 * Sub-agent profiles shipped by skills (PLAN-SUBAGENTS P3): a skill folder may contain `agent.json` with one profile
 * (description, instructions, tier, tools, writes; `name` defaults to the folder). The same strict validation as custom
 * profiles applies, and a skill can never replace a built-in or a user profile: on a name clash the skill profile is
 * skipped. Read per delivery, so the scan is cached briefly.
 */
const CACHE_MS = 5000;
const MAX_FILE_BYTES = 16384;
let cache: { readonly dir: string; readonly at: number; readonly profiles: readonly SkillProfile[] } | undefined;

export interface SkillProfile extends CustomProfile { readonly skill: string }

export function skillsDirectory(env: NodeJS.ProcessEnv = process.env): string {
  return path.resolve(env.VIPER_SKILLS_DIR?.trim() || "skills");
}

export function skillProfiles(dir = skillsDirectory(), now = Date.now()): readonly SkillProfile[] {
  if (cache && cache.dir === dir && now - cache.at < CACHE_MS) return cache.profiles;
  const profiles = scan(dir);
  cache = { dir, at: now, profiles };
  return profiles;
}

function scan(dir: string): SkillProfile[] {
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  const found: SkillProfile[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 100)) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const profile = readProfile(path.join(dir, entry.name, "agent.json"), entry.name);
    if (profile && !found.some(item => item.name === profile.name)) found.push(profile);
  }
  return found;
}

/** One skill's profile, or undefined when absent or invalid (a broken skill never affects other profiles). */
function readProfile(file: string, folder: string): SkillProfile | undefined {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return undefined;
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
    const candidate = { ...raw, name: typeof raw.name === "string" ? raw.name : folder.toLowerCase() };
    const checked = checkProfiles({ profiles: [candidate] });
    return checked.ok && checked.profiles[0] ? { ...checked.profiles[0], skill: folder } : undefined;
  } catch { return undefined; }
}

export function clearSkillProfileCache() { cache = undefined; }
