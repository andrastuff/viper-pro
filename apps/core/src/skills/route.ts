import fs from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { parseSkillMarkdown, sanitizeSkillName } from "./frontmatter.js";
import type { SkillLoader } from "./loader.js";
import { listSkillVersions, rollbackSkillVersion, snapshotSkillVersion } from "./versioning.js";
import { detectMemoryPoisoning } from "../memory/guard.js";

export const BUILTIN_SKILLS = new Set([
  "narrated-slideshow",
  "office-docs",
  "postgres-doctor",
  "python-data-plotter",
]);

const uploadSkillSchema = z.object({
  name: z.string().optional(),
  content: z.string().min(10, "Skill content too short").max(65536, "Skill content exceeds 64KB"),
  scripts: z.record(z.string(), z.string()).optional(),
}).strict();

function safeScriptPath(targetDir: string, relativePath: string): string {
  const normalized = path.normalize(relativePath).replace(/^(\.\.(\/|\\|$))+/, "");
  const resolved = path.resolve(targetDir, normalized);
  if (!resolved.startsWith(targetDir) || resolved === targetDir) {
    throw new Error(`Invalid script path: ${relativePath}`);
  }
  return resolved;
}

async function writeSkillFiles(targetDir: string, content: string, scripts?: Record<string, string>): Promise<void> {
  await fs.mkdir(targetDir, { recursive: true });
  await fs.writeFile(path.join(targetDir, "SKILL.md"), content, "utf8");
  if (scripts) {
    for (const [relPath, scriptBody] of Object.entries(scripts)) {
      const dest = safeScriptPath(targetDir, relPath);
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.writeFile(dest, scriptBody, "utf8");
    }
  }
}

function handleGetSkills(loader: SkillLoader) {
  return async (_req: FastifyRequest, reply: FastifyReply) => {
    await loader.loadAll();
    const skills = loader.list().map((s) => ({
      ...s,
      isBuiltin: BUILTIN_SKILLS.has(s.name),
      isDraft: s.name.startsWith("auto-") || (s.tags?.includes("draft") ?? false),
    }));
    return reply.code(200).send({ ok: true, skills, diagnostics: loader.diagnostics });
  };
}

function handleGetSkillByName(loader: SkillLoader) {
  return async (req: FastifyRequest<{ Params: { name: string } }>, reply: FastifyReply) => {
    try {
      const sanitized = sanitizeSkillName(req.params.name);
      const skill = await loader.loadSelected(sanitized);
      if (!skill) {
        return reply.code(404).send({ error: { code: "NOT_FOUND", message: `Skill '${req.params.name}' not found` } });
      }
      return reply.code(200).send({
        ok: true,
        skill: {
          name: skill.metadata.name,
          revision: skill.revision,
          metadata: skill.metadata,
          instructions: skill.instructions,
          scripts: skill.scripts.map((s) => ({ name: s.name, relativePath: s.relativePath, runtime: s.runtime })),
          isBuiltin: BUILTIN_SKILLS.has(skill.metadata.name),
        },
      });
    } catch {
      return reply.code(400).send({ error: { code: "INVALID_NAME", message: "Invalid skill name format" } });
    }
  };
}

function handleUploadSkill(loader: SkillLoader, onChanged?: () => Promise<void>) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const parsed = uploadSkillSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: { code: "INVALID_INPUT", message: parsed.error.issues[0]?.message ?? "Invalid input" } });
    }
    try {
      const fallback = parsed.data.name ?? "unnamed-skill";
      const { metadata } = parseSkillMarkdown(parsed.data.content, fallback);
      const name = metadata.name;
      if (BUILTIN_SKILLS.has(name)) {
        return reply.code(403).send({ error: { code: "FORBIDDEN", message: "Cannot overwrite built-in skills" } });
      }
      const targetDir = path.resolve(loader.skillsDir, name);
      await snapshotSkillVersion(loader.skillsDir, name, "upload");
      await writeSkillFiles(targetDir, parsed.data.content, parsed.data.scripts);
      await loader.refresh();
      if (onChanged) await onChanged().catch(() => {});
      const loaded = await loader.get(name);
      return reply.code(201).send({ ok: true, skill: loaded ? { ...loaded.metadata, revision: loaded.revision } : metadata });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to parse or save skill";
      return reply.code(400).send({ error: { code: "SKILL_ERROR", message } });
    }
  };
}

function handleDeleteSkill(loader: SkillLoader, onChanged?: () => Promise<void>) {
  return async (req: FastifyRequest<{ Params: { name: string } }>, reply: FastifyReply) => {
    try {
      const name = sanitizeSkillName(req.params.name);
      if (BUILTIN_SKILLS.has(name)) {
        return reply.code(403).send({ error: { code: "FORBIDDEN", message: "Cannot delete built-in skills" } });
      }
      const existing = await loader.get(name);
      if (!existing) {
        return reply.code(404).send({ error: { code: "NOT_FOUND", message: `Skill '${name}' not found` } });
      }
      const targetDir = path.resolve(loader.skillsDir, name);
      await fs.rm(targetDir, { recursive: true, force: true });
      await loader.refresh();
      if (onChanged) await onChanged().catch(() => {});
      return reply.code(200).send({ ok: true, deleted: name });
    } catch {
      return reply.code(400).send({ error: { code: "INVALID_NAME", message: "Invalid skill name format" } });
    }
  };
}

function handleReloadMcp(loader: SkillLoader, onChanged?: () => Promise<void>) {
  return async (_req: FastifyRequest, reply: FastifyReply) => {
    try {
      await loader.refresh();
      if (onChanged) await onChanged().catch(() => {});
      const skillsCount = loader.list().length;
      return reply.code(200).send({
        ok: true,
        reloaded: true,
        reloadedAt: Date.now(),
        skillsCount,
        message: "MCP tools and skills hot-reloaded successfully",
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to reload MCP tools";
      return reply.code(500).send({ error: { code: "RELOAD_FAILED", message } });
    }
  };
}

function handleGetSkillVersions(loader: SkillLoader) {
  return async (req: FastifyRequest<{ Params: { name: string } }>, reply: FastifyReply) => {
    try {
      const name = sanitizeSkillName(req.params.name);
      const versions = await listSkillVersions(loader.skillsDir, name);
      return reply.code(200).send({ ok: true, name, versions });
    } catch {
      return reply.code(400).send({ error: { code: "INVALID_NAME", message: "Invalid skill name format" } });
    }
  };
}

function handleRollbackSkill(loader: SkillLoader, onChanged?: () => Promise<void>) {
  return async (req: FastifyRequest<{ Params: { name: string }; Body?: { versionId?: string } }>, reply: FastifyReply) => {
    try {
      const name = sanitizeSkillName(req.params.name);
      if (BUILTIN_SKILLS.has(name)) {
        return reply.code(403).send({ error: { code: "FORBIDDEN", message: "Cannot rollback built-in skills" } });
      }
      const result = await rollbackSkillVersion(loader.skillsDir, name, req.body?.versionId);
      await loader.refresh();
      if (onChanged) await onChanged().catch(() => {});
      const loaded = await loader.get(name);
      return reply.code(200).send({
        ok: true,
        name,
        restoredVersionId: result.restoredVersionId,
        revision: loaded?.revision,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to rollback skill";
      const code = /not found|no version history/i.test(message) ? 404 : 400;
      return reply.code(code).send({ error: { code: code === 404 ? "NOT_FOUND" : "ROLLBACK_FAILED", message } });
    }
  };
}

const importSkillSchema = z.object({
  url: z.string().url().optional(),
  owner: z.string().min(1).max(100).optional(),
  repo: z.string().min(1).max(100).optional(),
  path: z.string().min(1).max(240).optional(),
  ref: z.string().min(1).max(100).optional(),
  name: z.string().optional(),
}).strict();

const ALLOWED_SKILL_HOSTS = new Set(["raw.githubusercontent.com", "agentskills.io"]);

/** `https://github.com/<owner>/<repo>/blob/<ref>/<path>` as its raw.githubusercontent.com address, or undefined for any other github.com link. */
function githubBlobToRaw(parsed: URL): string | undefined {
  if (parsed.hostname !== "github.com") return undefined;
  const parts = parsed.pathname.split("/").filter(Boolean);
  if (parts.length < 5 || parts[2] !== "blob") return undefined;
  return `https://raw.githubusercontent.com/${parts[0]}/${parts[1]}/${parts[3]}/${parts.slice(4).join("/")}`;
}

/** Only these places may be fetched: owner/repo/path on GitHub, a github.com blob link, or an https URL on an allowed host. */
function toRawGitHubUrl(input: z.infer<typeof importSkillSchema>): string {
  if (input.owner && input.repo && input.path) {
    const cleanPath = input.path.replace(/^\/+/, "");
    return `https://raw.githubusercontent.com/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/${encodeURIComponent(input.ref ?? "main")}/${cleanPath}`;
  }
  if (!input.url) throw new Error("Provide either url or owner/repo/path");
  const parsed = new URL(input.url);
  if (parsed.protocol !== "https:") throw new Error("Only https:// skill URLs are allowed");
  const blob = githubBlobToRaw(parsed);
  if (blob) return blob;
  if (!ALLOWED_SKILL_HOSTS.has(parsed.hostname)) throw new Error("Only github.com, raw.githubusercontent.com, or agentskills.io URLs are allowed");
  return parsed.toString();
}

type Outcome = { readonly status: number; readonly body: unknown };
const rejection = (status: number, code: string, message: string): Outcome => ({ status, body: { error: { code, message } } });

/** Downloads the skill text and checks its size and content; the text, or the rejection to send. */
async function fetchSkillText(rawUrl: string): Promise<string | Outcome> {
  const res = await fetch(rawUrl, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) return rejection(400, "FETCH_FAILED", `Failed to fetch skill (HTTP ${res.status})`);
  const content = await res.text();
  if (content.length < 10 || content.length > 65536) return rejection(400, "INVALID_SKILL", "Skill content size out of bounds");
  const guard = detectMemoryPoisoning(content);
  if (!guard.safe) return rejection(400, "SECURITY_REJECTED", `Skill rejected by security guard: ${guard.reason}`);
  return content;
}

/** Writes the skill (keeping a version snapshot), refreshes the loader and tells listeners. Built-in skills are never overwritten. */
async function installSkill(loader: SkillLoader, onChanged: (() => Promise<void>) | undefined, content: string, name: string | undefined, rawUrl: string): Promise<Outcome> {
  const { metadata } = parseSkillMarkdown(content, name ?? "imported-skill");
  if (BUILTIN_SKILLS.has(metadata.name)) return rejection(403, "FORBIDDEN", "Cannot overwrite built-in skills");
  await snapshotSkillVersion(loader.skillsDir, metadata.name, "import");
  await writeSkillFiles(path.resolve(loader.skillsDir, metadata.name), content);
  await loader.refresh();
  if (onChanged) await onChanged().catch(() => {});
  const loaded = await loader.get(metadata.name);
  return { status: 201, body: { ok: true, sourceUrl: rawUrl, skill: loaded ? { ...loaded.metadata, revision: loaded.revision } : metadata } };
}

function handleImportSkill(loader: SkillLoader, onChanged?: () => Promise<void>) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const parsed = importSkillSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: { code: "INVALID_INPUT", message: parsed.error.issues[0]?.message ?? "Invalid input" } });
    }
    try {
      const rawUrl = toRawGitHubUrl(parsed.data);
      const fetched = await fetchSkillText(rawUrl);
      const outcome = typeof fetched === "string" ? await installSkill(loader, onChanged, fetched, parsed.data.name, rawUrl) : fetched;
      return reply.code(outcome.status).send(outcome.body);
    } catch (err) {
      return reply.code(400).send({ error: { code: "IMPORT_FAILED", message: err instanceof Error ? err.message : "Failed to import skill" } });
    }
  };
}

export function registerSkillsRoutes(app: FastifyInstance, loader: SkillLoader, onChanged?: () => Promise<void>) {
  app.get("/api/v1/skills", handleGetSkills(loader));
  app.get("/api/v1/skills/:name", handleGetSkillByName(loader));
  app.get("/api/v1/skills/:name/versions", handleGetSkillVersions(loader));
  app.post("/api/v1/skills", handleUploadSkill(loader, onChanged));
  app.post("/api/v1/skills/import", handleImportSkill(loader, onChanged));
  app.post("/api/v1/skills/:name/rollback", handleRollbackSkill(loader, onChanged));
  app.delete("/api/v1/skills/:name", handleDeleteSkill(loader, onChanged));
  app.post("/api/v1/mcp/reload", handleReloadMcp(loader, onChanged));
}
