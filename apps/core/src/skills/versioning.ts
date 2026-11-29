import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { sanitizeSkillName } from "./frontmatter.js";

const HISTORY_DIR = ".history";
const MAX_VERSIONS_PER_SKILL = 20;

export interface SkillVersionMeta {
  readonly versionId: string;
  readonly createdAt: string;
  readonly reason: string;
  readonly sha256: string;
}

interface StoredSkillVersion extends SkillVersionMeta {
  readonly content: string;
}

function sha256Hex(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

function historyDirFor(skillsDir: string, skillName: string): string {
  const safe = sanitizeSkillName(skillName);
  return path.join(path.resolve(skillsDir), HISTORY_DIR, safe);
}

function skillFileFor(skillsDir: string, skillName: string): string {
  const safe = sanitizeSkillName(skillName);
  return path.join(path.resolve(skillsDir), safe, "SKILL.md");
}

function validateVersionId(versionId: string): string {
  if (!/^v\d+-[a-f0-9]{8}$/.test(versionId)) {
    throw new Error("Invalid skill version id");
  }
  return versionId;
}

async function readVersionEntries(dir: string): Promise<readonly StoredSkillVersion[]> {
  let files: string[];
  try {
    files = await fs.readdir(dir);
  } catch {
    return [];
  }
  const jsonFiles = files.filter((f) => f.endsWith(".json")).sort().reverse();
  const entries: StoredSkillVersion[] = [];
  for (const file of jsonFiles) {
    try {
      const raw = await fs.readFile(path.join(dir, file), "utf8");
      const parsed = JSON.parse(raw) as Partial<StoredSkillVersion>;
      if (parsed.versionId && parsed.createdAt && parsed.sha256 && typeof parsed.content === "string") {
        entries.push({
          versionId: parsed.versionId,
          createdAt: parsed.createdAt,
          reason: parsed.reason ?? "update",
          sha256: parsed.sha256,
          content: parsed.content,
        });
      }
    } catch {
      // Skip corrupt history files
    }
  }
  return entries;
}

/**
 * Snapshots the current SKILL.md for `skillName` into `<skillsDir>/.history/<name>/`
 * before an overwrite/refinement. Deduplicates identical consecutive contents.
 */
export async function snapshotSkillVersion(
  skillsDir: string,
  skillName: string,
  reason = "update",
): Promise<SkillVersionMeta | null> {
  const filePath = skillFileFor(skillsDir, skillName);
  let content: string;
  try {
    content = await fs.readFile(filePath, "utf8");
  } catch {
    return null;
  }

  const sha256 = sha256Hex(content);
  const dir = historyDirFor(skillsDir, skillName);
  const existing = await readVersionEntries(dir);
  if (existing[0]?.sha256 === sha256) {
    return {
      versionId: existing[0].versionId,
      createdAt: existing[0].createdAt,
      reason: existing[0].reason,
      sha256: existing[0].sha256,
    };
  }

  await fs.mkdir(dir, { recursive: true });
  const now = Date.now();
  const versionId = `v${now}-${sha256.slice(0, 8)}`;
  const record: StoredSkillVersion = {
    versionId,
    createdAt: new Date(now).toISOString(),
    reason,
    sha256,
    content,
  };
  await fs.writeFile(path.join(dir, `${versionId}.json`), JSON.stringify(record), "utf8");

  // Prune oldest snapshots beyond MAX_VERSIONS_PER_SKILL
  const all = await readVersionEntries(dir);
  for (const stale of all.slice(MAX_VERSIONS_PER_SKILL)) {
    await fs.rm(path.join(dir, `${stale.versionId}.json`), { force: true }).catch(() => {});
  }

  return { versionId: record.versionId, createdAt: record.createdAt, reason: record.reason, sha256: record.sha256 };
}

/** Lists saved version snapshots for `skillName`, newest first. */
export async function listSkillVersions(skillsDir: string, skillName: string): Promise<readonly SkillVersionMeta[]> {
  const entries = await readVersionEntries(historyDirFor(skillsDir, skillName));
  return entries.map(({ versionId, createdAt, reason, sha256 }) => ({ versionId, createdAt, reason, sha256 }));
}

/**
 * Restores a previous version of `SKILL.md` (defaults to the most recent snapshot).
 * Snapshots the current file as `"pre-rollback"` first so rollbacks are themselves undoable.
 */
export async function rollbackSkillVersion(
  skillsDir: string,
  skillName: string,
  versionId?: string,
): Promise<{ readonly restoredVersionId: string; readonly content: string }> {
  const dir = historyDirFor(skillsDir, skillName);
  const entries = await readVersionEntries(dir);
  if (entries.length === 0) {
    throw new Error(`No version history found for skill '${skillName}'`);
  }
  const target = versionId
    ? entries.find((e) => e.versionId === validateVersionId(versionId))
    : entries[0];
  if (!target) {
    throw new Error(`Version '${versionId}' not found for skill '${skillName}'`);
  }

  await snapshotSkillVersion(skillsDir, skillName, "pre-rollback");
  const skillFile = skillFileFor(skillsDir, skillName);
  await fs.mkdir(path.dirname(skillFile), { recursive: true });
  await fs.writeFile(skillFile, target.content, "utf8");
  return { restoredVersionId: target.versionId, content: target.content };
}
