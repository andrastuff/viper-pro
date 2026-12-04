import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { FALLBACK_CHANGELOG, parseChangelog, type ChangelogPayload } from "@/lib/changelog";

function candidateDirs(): string[] {
  const dirs: string[] = [];
  const rootEnv = process.env.VIPER_PRO_WORKSPACE_ROOT?.trim();
  if (rootEnv) dirs.push(path.resolve(/*turbopackIgnore: true*/ rootEnv));

  let dir = process.cwd();
  for (let depth = 0; depth <= 5; depth++) {
    dirs.push(dir);
    const parent = path.dirname(/*turbopackIgnore: true*/ dir);
    if (parent === dir) break;
    dir = parent;
  }
  return dirs;
}

async function readChangelogMarkdown(): Promise<string | null> {
  for (const dir of candidateDirs()) {
    for (const name of ["CHANGELOG.md", "changelog.md"]) {
      const target = path.join(/*turbopackIgnore: true*/ dir, name);
      try {
        return await fs.readFile(/*turbopackIgnore: true*/ target, "utf8");
      } catch {
        // Try next candidate
      }
    }
  }
  return null;
}

/** Serves parsed release entries from root CHANGELOG.md for the About dialog. */
export async function GET(): Promise<Response> {
  const markdown = await readChangelogMarkdown();
  const parsed = markdown ? parseChangelog(markdown) : [];
  const releases = parsed.length > 0 ? parsed : FALLBACK_CHANGELOG;
  const latest = releases[0]!;
  const payload: ChangelogPayload = {
    latestVersion: latest.version,
    latestStatus: latest.status ?? "Stable",
    releases,
    source: parsed.length > 0 ? "file" : "fallback",
  };
  return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
}
