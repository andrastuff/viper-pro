import fs from "node:fs/promises";
import path from "node:path";
import { loadSkill } from "./catalog.js";
import type { SkillDefinition } from "./types.js";
import { packageFiles } from "./package-files.js";
import { appPath } from "../config/app-root.js";

/** Execute an immutable copy of the reviewed code, not a mutable live skill directory. */
export async function skillSnapshot(skill: SkillDefinition) {
  const root = appPath("artifacts"); await fs.mkdir(root, { recursive: true });
  const folder = await fs.mkdtemp(path.join(root, "skill-execution-"));
  const close = async () => {
    if (path.dirname(folder) !== root || !path.basename(folder).startsWith("skill-execution-")) throw new Error("Invalid snapshot cleanup path");
    await fs.rm(folder, { recursive: true, force: true });
  };
  try {
    for (const file of await packageFiles(skill.skillDir)) {
      const target = path.join(folder, file.relative);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, file.bytes, { flag: "wx", mode: 0o600 });
    }
    const pinned = await loadSkill(folder, skill.metadata.name);
    if (pinned.revision !== skill.revision) throw new Error("Skill changed while preparing execution; review again");
    return { skill: pinned, close };
  } catch (error) { await close(); throw error; }
}
