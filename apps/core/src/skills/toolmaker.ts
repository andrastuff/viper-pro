import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { executeProgram } from "../tools/os/shell.js";
import { sanitizeSkillName } from "./frontmatter.js";
import type { SkillLoader } from "./loader.js";

export const BUILTIN_SKILLS = new Set([
  "architecture-diagram",
  "arxiv",
  "claude-code",
  "codebase-inspection",
  "codex",
  "computer-use",
  "document-to-action-items",
  "grounded-citations",
  "kaggle-competitions",
  "narrated-slideshow",
  "office-docs",
  "postgres-doctor",
  "python-data-plotter",
  "sdlc-review",
  "simplify-code",
  "systematic-debugging",
  "test-driven-development",
]);

const ALLOWED_RUNTIMES: Readonly<Record<string, string>> = {
  ".py": "python",
  ".js": "node",
  ".ts": "node",
  ".sh": "bash",
  ".ps1": "powershell",
  ".sql": "sql",
};

export interface SkillProposal {
  readonly name: string;
  readonly description: string;
  readonly instructions: string;
  readonly tags?: readonly string[] | undefined;
  readonly scripts?: Readonly<Record<string, string>> | undefined;
  readonly explanation?: string | undefined;
}

function validateProposalMeta(proposal: SkillProposal): string {
  const name = sanitizeSkillName(proposal.name);
  if (name.length < 2 || name.length > 64) {
    throw new Error("Skill name must be between 2 and 64 characters");
  }
  if (BUILTIN_SKILLS.has(name)) {
    throw new Error(`Cannot overwrite built-in skill '${name}'`);
  }
  if (!proposal.description || proposal.description.trim().length < 5) {
    throw new Error("Skill description must be at least 5 characters");
  }
  if (!proposal.instructions || proposal.instructions.trim().length < 10) {
    throw new Error("Skill instructions must be at least 10 characters");
  }
  return name;
}

function isPathTraversal(normalized: string): boolean {
  if (normalized === "." || normalized === "..") return true;
  if (normalized.startsWith("../") || normalized.includes("/../")) return true;
  return path.isAbsolute(normalized) || /^[a-zA-Z]:/.test(normalized);
}

function validateProposalScripts(unvalidated?: Readonly<Record<string, string>>): Record<string, string> {
  const scripts: Record<string, string> = {};
  if (!unvalidated) return scripts;

  for (const [relPath, content] of Object.entries(unvalidated)) {
    const normalized = path.normalize(relPath).replace(/\\/g, "/");
    if (isPathTraversal(normalized)) {
      throw new Error(`Invalid script path: ${relPath}`);
    }
    const ext = path.extname(normalized).toLowerCase();
    if (!ALLOWED_RUNTIMES[ext]) {
      throw new Error(`Unsupported script extension '${ext}' for ${relPath}. Allowed: ${Object.keys(ALLOWED_RUNTIMES).join(", ")}`);
    }
    if (Buffer.byteLength(content) > 65536) {
      throw new Error(`Script '${relPath}' exceeds maximum size of 64KB`);
    }
    scripts[normalized] = content;
  }
  return scripts;
}

export function validateSkillProposal(proposal: SkillProposal): { name: string; scripts: Record<string, string> } {
  const name = validateProposalMeta(proposal);
  const scripts = validateProposalScripts(proposal.scripts);
  return { name, scripts };
}

export function buildSkillMarkdownContent(proposal: SkillProposal): string {
  const tagsList = proposal.tags && proposal.tags.length > 0
    ? `[${proposal.tags.map((t) => JSON.stringify(t.trim())).join(", ")}]`
    : `[custom, autonomous]`;

  const safeDesc = JSON.stringify(proposal.description.trim().replace(/\n/g, " "));

  return `---
name: ${proposal.name}
description: ${safeDesc}
version: 1.0.0
tags: ${tagsList}
---

# ${proposal.name} SOP

${proposal.instructions.trim()}
`;
}

function resolveDryRunCommand(runtime: string, filePath: string) {
  if (runtime === "python") {
    const py = process.platform === "win32" ? "python" : "python3";
    return { binary: py, args: ["-I", "-X", "utf8", filePath] };
  }
  if (runtime === "node") {
    const isTs = filePath.endsWith(".ts");
    return { binary: process.execPath, args: [...(isTs ? ["--experimental-strip-types"] : []), filePath] };
  }
  if (runtime === "powershell") {
    return { binary: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-File", filePath] };
  }
  if (runtime === "bash") {
    return { binary: "/bin/bash", args: [filePath] };
  }
  throw new Error(`Runtime '${runtime}' does not support dry-run`);
}

export async function dryRunSkillScript(params: {
  readonly runtime: string;
  readonly scriptContent: string;
  readonly fileName?: string | undefined;
  readonly testInput?: string | undefined;
  readonly timeoutMs?: number | undefined;
}) {
  const scriptName = params.fileName ?? (params.runtime === "python" ? "script.py" : "script.js");
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(scriptName)) throw new Error("Invalid dry-run script filename");
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "viper-dryrun-"));
  const scriptPath = path.join(tmpDir, scriptName);

  try {
    await fs.writeFile(scriptPath, params.scriptContent, "utf8");
    const cmd = resolveDryRunCommand(params.runtime, scriptPath);
    const start = Date.now();
    const result = await executeProgram(cmd.binary, cmd.args, {
      cwd: tmpDir,
      env: { VIPER_TEST_INPUT: params.testInput ?? "" },
      timeoutMs: params.timeoutMs ?? 15000,
      maxBufferBytes: 32768,
    });
    return {
      ok: result.exitCode === 0,
      exitCode: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
      timedOut: result.timedOut ?? false,
      durationMs: Date.now() - start,
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function writeSkillFilesAtomically(tempTarget: string, proposal: SkillProposal, scripts: Record<string, string>) {
  const markdown = buildSkillMarkdownContent(proposal);
  await fs.writeFile(path.join(tempTarget, "SKILL.md"), markdown, "utf8");

  for (const [relPath, body] of Object.entries(scripts)) {
    const dest = path.resolve(tempTarget, relPath);
    if (!dest.startsWith(tempTarget + path.sep)) {
      throw new Error(`Script path resolved outside target directory: ${relPath}`);
    }
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, body, "utf8");
  }
}

export async function commitSkillProposal(skillsDir: string, proposal: SkillProposal, loader: SkillLoader) {
  const { name, scripts } = validateSkillProposal(proposal);
  const baseSkillsDir = path.resolve(skillsDir);
  const targetDir = path.resolve(baseSkillsDir, name);
  if (!targetDir.startsWith(baseSkillsDir + path.sep)) {
    throw new Error(`Invalid skill target directory: ${targetDir}`);
  }

  const tempTarget = path.resolve(baseSkillsDir, `.${name}.tmp-${randomUUID()}`);
  await fs.mkdir(tempTarget, { recursive: true });

  try {
    await writeSkillFilesAtomically(tempTarget, proposal, scripts);
    await fs.rm(targetDir, { recursive: true, force: true }).catch(() => {});
    await fs.rename(tempTarget, targetDir);
  } catch (err) {
    await fs.rm(tempTarget, { recursive: true, force: true }).catch(() => {});
    throw err;
  }

  await loader.refresh();
  const loaded = await loader.get(name);
  if (!loaded) {
    throw new Error(`Skill '${name}' was written but failed to load in catalog`);
  }

  return {
    ok: true,
    installed: true,
    name: loaded.metadata.name,
    revision: loaded.revision,
    description: loaded.metadata.description,
    scriptCount: loaded.scripts.length,
    scripts: loaded.scripts.map((s) => s.relativePath),
    message: `Skill '${name}' berhasil dipasang ke Katalog Skill Viper Pro.`,
  };
}

export interface SkillPatchInput {
  readonly skill: string;
  readonly pitfall?: string | undefined;
  readonly rule?: string | undefined;
  readonly procedure?: string | undefined;
  readonly file?: { readonly path: string; readonly content: string } | undefined;
  readonly explanation?: string | undefined;
}

function applyMarkdownPatch(content: string, input: SkillPatchInput): string {
  let res = content;
  if (input.rule) {
    const heading = /## Rules/i;
    res = heading.test(res) ? res.replace(heading, `## Rules\n- ${input.rule.trim()}`) : `${res}\n\n## Rules\n- ${input.rule.trim()}`;
  }
  if (input.pitfall) {
    const heading = /## Pitfalls/i;
    res = heading.test(res) ? res.replace(heading, `## Pitfalls\n- ${input.pitfall.trim()}`) : `${res}\n\n## Pitfalls\n- ${input.pitfall.trim()}`;
  }
  if (input.procedure) {
    const heading = /## Procedure/i;
    res = heading.test(res) ? res.replace(heading, `## Procedure\n${input.procedure.trim()}`) : `${res}\n\n## Procedure\n${input.procedure.trim()}`;
  }
  return res;
}

export async function patchSkill(skillsDir: string, input: SkillPatchInput, loader: SkillLoader) {
  const name = sanitizeSkillName(input.skill);
  const targetDir = path.resolve(skillsDir, name);
  const skillMdPath = path.join(targetDir, "SKILL.md");
  await fs.access(skillMdPath);

  if (input.file) {
    const normalized = path.normalize(input.file.path).replace(/\\/g, "/");
    if (isPathTraversal(normalized)) throw new Error(`Invalid file path: ${input.file.path}`);
    const filePath = path.resolve(targetDir, normalized);
    if (!filePath.startsWith(targetDir + path.sep)) throw new Error("Path resolved outside skill directory");
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, input.file.content, "utf8");
  }

  if (input.pitfall || input.rule || input.procedure) {
    const existing = await fs.readFile(skillMdPath, "utf8");
    const updated = applyMarkdownPatch(existing, input);
    await fs.writeFile(skillMdPath, updated, "utf8");
  }

  await loader.refresh();
  const fileNotice = input.file ? ` · Skill '${name}' written (${input.file.path})` : "";
  const review = `💾 Self-improvement review: Skill '${name}' patched${fileNotice}`;
  return { ok: true, patched: true, name, review, message: review, explanation: input.explanation };
}
