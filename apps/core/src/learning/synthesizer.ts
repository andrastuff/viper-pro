import fs from "node:fs/promises";
import path from "node:path";
import { pitfallCandidates, skillCandidates, type LedgerRow } from "./candidates.js";
import { readRecentLedger } from "./ledger.js";
import type { QueryableDb } from "../runtime/provisioning.js";
import { snapshotSkillVersion } from "../skills/versioning.js";

export interface SynthesizedSkill {
  readonly slug: string;
  readonly filePath: string;
  readonly steps: readonly string[];
  readonly runs: number;
  readonly created: boolean;
  readonly refined?: boolean;
}

function slugify(steps: readonly string[]): string {
  const joined = steps.slice(0, 4).join("-").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `auto-${joined || "workflow"}`.slice(0, 48);
}

/** Formats a Hermes-style procedural SKILL.md draft from recurring tool-call sequences and recovered pitfalls. */
export function draftSkillMarkdown(input: {
  readonly slug: string;
  readonly steps: readonly string[];
  readonly runs: number;
  readonly pitfalls: readonly { readonly tool: string; readonly recoveredRuns: number }[];
}): string {
  const relevantPitfalls = input.pitfalls.filter((p) => input.steps.includes(p.tool));
  const lines = [
    "---",
    `name: ${input.slug}`,
    `description: Auto-synthesized workflow from ${input.runs} successful runs (${input.steps.join(" -> ")}).`,
    "status: draft",
    "---",
    "",
    `# ${input.slug}`,
    "",
    `> Synthesized automatically from **${input.runs}** proven runs.`,
    "",
    "## Workflow Steps",
    ...input.steps.map((step, i) => `${i + 1}. \`${step}\``),
    "",
  ];
  if (relevantPitfalls.length > 0) {
    lines.push("## Known Pitfalls & Recovery");
    for (const p of relevantPitfalls) {
      lines.push(`- \`${p.tool}\`: recovered after failure in ${p.recoveredRuns} run(s) — verify inputs before retrying.`);
    }
    lines.push("");
  }
  lines.push("## Verification", "- Confirm final outputs match user expectations before reporting completion.", "");
  return lines.join("\n");
}

/**
 * Closed-loop skill synthesizer: inspects tool-call ledger rows and writes new SKILL.md drafts
 * into `skillsDir/<slug>/SKILL.md` without overwriting existing skills.
 */
export async function synthesizeSkillDrafts(
  rows: readonly LedgerRow[],
  skillsDir: string,
  limit = 3,
): Promise<readonly SynthesizedSkill[]> {
  const candidates = skillCandidates(rows, limit);
  if (candidates.length === 0) return [];
  const pitfalls = pitfallCandidates(rows, 10);
  const results: SynthesizedSkill[] = [];

  for (const candidate of candidates) {
    const slug = slugify(candidate.steps);
    const dir = path.join(skillsDir, slug);
    const filePath = path.join(dir, "SKILL.md");
    let exists = false;
    try {
      await fs.access(filePath);
      exists = true;
    } catch {
      exists = false;
    }
    if (exists) {
      const existing = await fs.readFile(filePath, "utf8").catch(() => "");
      const markdown = draftSkillMarkdown({ slug, steps: candidate.steps, runs: candidate.runs, pitfalls });
      // Auto-refine only auto-synthesized draft skills when new runs/pitfalls change the content
      if (/^status:\s*draft$/m.test(existing) && existing !== markdown) {
        await snapshotSkillVersion(skillsDir, slug, "auto-refine");
        await fs.writeFile(filePath, markdown, "utf8");
        results.push({ slug, filePath, steps: candidate.steps, runs: candidate.runs, created: false, refined: true });
      } else {
        results.push({ slug, filePath, steps: candidate.steps, runs: candidate.runs, created: false, refined: false });
      }
      continue;
    }
    await fs.mkdir(dir, { recursive: true });
    const markdown = draftSkillMarkdown({ slug, steps: candidate.steps, runs: candidate.runs, pitfalls });
    await fs.writeFile(filePath, markdown, "utf8");
    results.push({ slug, filePath, steps: candidate.steps, runs: candidate.runs, created: true });
  }

  return results;
}

/**
 * Periodic / post-task closed-loop synthesizer backed by the engine's tool_calls ledger.
 * Safe to call repeatedly: existing SKILL.md files are never overwritten.
 */
export async function synthesizeSkillsFromDb(
  db: QueryableDb,
  skillsDir: string,
  days = 14,
): Promise<readonly SynthesizedSkill[]> {
  const rows = await readRecentLedger(db, days);
  if (rows.length < 4) return [];
  return synthesizeSkillDrafts(rows, skillsDir);
}
