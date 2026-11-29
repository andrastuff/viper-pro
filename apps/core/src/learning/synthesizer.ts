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

/** Name used before readable names existed: the first four raw tool names. Kept to recognise and migrate old drafts. */
export function legacySlug(steps: readonly string[]): string {
  const joined = steps.slice(0, 4).join("-").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `auto-${joined || "workflow"}`.slice(0, 48);
}

/** Short action word (slug) and Indonesian label for the tools people recognise; anything else keeps its raw name. */
const ACTIONS: Readonly<Record<string, readonly [string, string]>> = {
  os_grep: ["find", "cari"], os_directory_list: ["browse", "telusuri folder"], os_code_outline: ["outline", "lihat struktur"], os_code_navigate: ["navigate", "telusuri kode"],
  os_repo_map: ["map", "petakan repo"], os_file_read: ["read", "baca"], os_file_edit: ["edit", "ubah"], os_file_write: ["write", "tulis"],
  os_project_check: ["verify", "periksa"], os_shell_exec: ["run", "jalankan"], python_execute: ["python", "olah dengan Python"],
  os_git_status: ["status", "cek status git"], os_git_diff: ["diff", "lihat perubahan"], os_git_checkpoint: ["checkpoint", "buat checkpoint"],
  web_search: ["search", "cari di web"], browser_fetch: ["fetch", "ambil halaman"], browser_extract: ["extract", "ekstrak data"], web_read_document: ["read-doc", "baca dokumen"],
  gmail_search: ["email", "cari email"], gmail_read: ["email", "baca email"], calendar_list_events: ["calendar", "cek kalender"],
  sheets_read_values: ["sheet", "baca sheet"], sheets_update_values: ["sheet", "ubah sheet"], artifact_publish: ["publish", "publikasikan"],
};

/** Whole-workflow names for the sequences that occur most, so the list reads like what the workflow does. */
const KNOWN_WORKFLOWS: Readonly<Record<string, readonly [string, string]>> = {
  "find>read>edit": ["find-and-edit-code", "Cari lalu ubah kode"],
  "read>edit>verify": ["edit-code-and-verify", "Ubah kode lalu periksa hasilnya"],
  "read>edit>run": ["edit-code-and-run", "Ubah kode lalu jalankan"],
  "find>read>edit>verify": ["find-edit-and-verify-code", "Cari, ubah, lalu periksa kode"],
  "read>edit": ["edit-code", "Baca lalu ubah kode"],
  "find>read": ["find-and-read-code", "Cari lalu baca kode"],
  "read>python>write": ["process-file-with-python", "Olah berkas dengan Python"],
  "search>fetch": ["research-the-web", "Riset web"],
  "email>email": ["review-email", "Tinjau email"],
};

/** Consecutive repeats collapse (read, read -> read) so a long run of the same tool does not make the name longer. */
function actionsOf(steps: readonly string[]): readonly [string, string][] | undefined {
  const out: [string, string][] = [];
  for (const step of steps.slice(0, 4)) {
    const action = ACTIONS[step];
    if (!action) return undefined;
    if (out.at(-1)?.[0] !== action[0]) out.push([action[0], action[1]]);
  }
  return out.length > 0 ? out : undefined;
}

/** Readable name and title of a recurring workflow; unknown tools fall back to the old tool-name slug. */
export function workflowIdentity(steps: readonly string[]): { readonly slug: string; readonly title: string } {
  const actions = actionsOf(steps);
  if (!actions) return { slug: legacySlug(steps), title: steps.slice(0, 4).join(" → ") };
  const known = KNOWN_WORKFLOWS[actions.map(([word]) => word).join(">")];
  if (known) return { slug: `auto-${known[0]}`.slice(0, 48), title: known[1] };
  const label = actions.map(([, text]) => text).join(", lalu ");
  return { slug: `auto-${actions.map(([word]) => word).join("-")}`.slice(0, 48), title: label.charAt(0).toUpperCase() + label.slice(1) };
}

/** Formats a Hermes-style procedural SKILL.md draft from recurring tool-call sequences and recovered pitfalls. */
export function draftSkillMarkdown(input: {
  readonly slug: string;
  readonly steps: readonly string[];
  readonly runs: number;
  readonly pitfalls: readonly { readonly tool: string; readonly recoveredRuns: number }[];
}): string {
  const relevantPitfalls = input.pitfalls.filter((p) => input.steps.includes(p.tool));
  const { title } = workflowIdentity(input.steps);
  const lines = [
    "---",
    `name: ${input.slug}`,
    `description: "${title} (alur otomatis dari ${input.runs} run berhasil: ${input.steps.join(" -> ")})."`,
    "status: draft",
    "---",
    "",
    `# ${title}`,
    "",
    `> Draf otomatis dari **${input.runs}** run yang berhasil. Tinjau sebelum dipakai sebagai SOP.`,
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

/** Renames a draft that still has the old raw-tool-name slug (and its version history) to the readable one; never touches a skill the user edited. */
async function migrateLegacyDraft(skillsDir: string, legacy: string, slug: string): Promise<void> {
  if (legacy === slug) return;
  const from = path.join(skillsDir, legacy), to = path.join(skillsDir, slug);
  const existing = await fs.readFile(path.join(from, "SKILL.md"), "utf8").catch(() => "");
  if (!/^status:\s*draft$/m.test(existing) || await fs.access(to).then(() => true, () => false)) return;
  await fs.rename(from, to);
  const history = path.join(path.resolve(skillsDir), ".history");
  await fs.rename(path.join(history, legacy), path.join(history, slug)).catch(() => undefined);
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
    const { slug } = workflowIdentity(candidate.steps);
    await migrateLegacyDraft(skillsDir, legacySlug(candidate.steps), slug);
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
