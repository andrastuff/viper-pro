import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { appPath } from "../config/app-root.js";
import { OS_TOOLS_DEFINITIONS } from "../tools/os/index.js";
import { AGENT_PROFILES, type ProAgentProfile } from "./profiles.js";

/**
 * User-defined sub-agent profiles (PLAN-SUBAGENTS P3), stored next to models.json. A profile can only narrow the parent's
 * tools; tools that change things (write, edit, shell, ...) require `writes`, so the engine runs it as the single writer.
 */
const WRITE_TOOL = /write|edit|rollback|checkpoint|worktree_create|docker_exec|shell_exec/;
export const KNOWN_TOOLS: readonly string[] = Object.freeze(OS_TOOLS_DEFINITIONS.map(tool => tool.name).sort());
const BUILTIN = new Set(AGENT_PROFILES.map(profile => profile.name));

const profileSchema = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_-]{1,31}$/, "nama: huruf kecil, angka, - atau _, 2-32 karakter"),
  description: z.string().trim().min(10).max(200),
  instructions: z.string().trim().min(10).max(2000),
  tier: z.enum(["fast", "balanced", "deep", "parent"]),
  tools: z.array(z.string()).min(1).max(40),
  writes: z.boolean().optional(),
}).strict();
const fileSchema = z.object({ profiles: z.array(profileSchema).max(20) }).strict();

export type CustomProfile = z.infer<typeof profileSchema>;
export type ProfileCheck = { readonly ok: true; readonly profiles: readonly CustomProfile[] } | { readonly ok: false; readonly message: string };

export function profilesPath(): string { return appPath(".viper", "config", "agents.json"); }

/** Validates a full list of custom profiles; every problem is reported in Indonesian for the settings form. */
export function checkProfiles(input: unknown): ProfileCheck {
  const parsed = fileSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues.map(issue => `${issue.path.join(".")}: ${issue.message}`).join("; ") };
  const seen = new Set<string>();
  for (const profile of parsed.data.profiles) {
    if (BUILTIN.has(profile.name)) return { ok: false, message: `"${profile.name}" adalah profil bawaan` };
    if (seen.has(profile.name)) return { ok: false, message: `nama "${profile.name}" dipakai dua kali` };
    seen.add(profile.name);
    const unknown = profile.tools.filter(tool => !KNOWN_TOOLS.includes(tool));
    if (unknown.length > 0) return { ok: false, message: `${profile.name}: tool tidak dikenal: ${unknown.join(", ")}` };
    if (!profile.writes && profile.tools.some(tool => WRITE_TOOL.test(tool))) {
      return { ok: false, message: `${profile.name}: tool yang mengubah sesuatu butuh opsi "boleh mengubah file"` };
    }
  }
  return { ok: true, profiles: parsed.data.profiles };
}

/** A missing or broken file means no custom profiles; it never takes the built-in ones down. */
export function loadCustomProfiles(file = profilesPath()): readonly CustomProfile[] {
  try {
    if (!fs.existsSync(file)) return [];
    const checked = checkProfiles(JSON.parse(fs.readFileSync(file, "utf8")));
    return checked.ok ? checked.profiles : [];
  } catch { return []; }
}

export async function saveCustomProfiles(profiles: readonly CustomProfile[], file = profilesPath()): Promise<void> {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  await fs.promises.writeFile(temp, JSON.stringify({ profiles }, null, 2) + "\n", "utf8");
  await fs.promises.rename(temp, file); // atomic: a crash never leaves a half-written file
}

/** Built-in plus custom profiles, as the engine and the tier routing see them. */
export function allProfiles(file?: string): readonly ProAgentProfile[] {
  return [...AGENT_PROFILES, ...loadCustomProfiles(file).map(({ writes, ...profile }) => ({ ...profile, ...(writes ? { writes } : {}) }))];
}
