import fs from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AuthenticatedIdentity, EngineHttpOptions } from "viper-engine";
import { z } from "zod";
import { bearer, fail } from "../auth/http.js";
import { loadSkill } from "./catalog.js";
import { parseSkillMarkdown } from "./frontmatter.js";
import { discoverGitHubSkills, readGitHubSkill } from "./github.js";
import type { SkillLoader } from "./loader.js";

const url = z.string().trim().min(1).max(256);
const preview = z.object({ url }).strict();
const install = preview.extend({ commit: z.string().regex(/^[a-f0-9]{40}$/), directory: z.string().max(1024) }).strict();

interface Deps {
  readonly loader: SkillLoader;
  readonly authenticate: EngineHttpOptions["authenticate"];
  readonly authorize: (identity: AuthenticatedIdentity) => Promise<boolean>;
  readonly onChanged?: (() => Promise<void>) | undefined;
  readonly fetcher?: typeof fetch;
  readonly reserved: ReadonlySet<string>;
}

async function operator(deps: Deps, request: FastifyRequest, reply: FastifyReply) {
  reply.header("Cache-Control", "private, no-store");
  const token = bearer(request);
  const identity = token ? await deps.authenticate(token).catch(() => undefined) : undefined;
  if (!identity) { fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again."); return false; }
  if (await deps.authorize(identity)) return true;
  fail(reply, 403, "FORBIDDEN", "Only the Viper operator can import a skill.");
  return false;
}

async function writeGitHubSkill(deps: Deps, source: z.infer<typeof install>) {
  const { files, fallback } = await readGitHubSkill(source, deps.fetcher);
  const { metadata } = parseSkillMarkdown(files.get("SKILL.md")!.toString("utf8"), fallback);
  const root = deps.loader.skillsDir;
  const target = path.join(root, metadata.name);
  deps.loader.invalidateDiscovery();
  const catalog = await deps.loader.catalog();
  if (catalog.size >= 100) throw new Error("Skill catalog already contains 100 skills");
  if (deps.reserved.has(metadata.name) || catalog.get(metadata.name)) throw new Error(`Skill '${metadata.name}' already exists`);
  await fs.mkdir(root, { recursive: true });
  const stage = await fs.mkdtemp(path.join(root, ".github-import-"));
  try {
    for (const [relative, bytes] of files) {
      const destination = path.join(stage, relative);
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.writeFile(destination, bytes, { flag: "wx" });
    }
    const skill = await loadSkill(stage, metadata.name);
    const exists = await fs.lstat(target).then(() => true, (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return false;
      throw error;
    });
    if (exists) throw new Error(`Skill folder '${metadata.name}' already exists`);
    await fs.rename(stage, target);
    deps.loader.invalidateDiscovery();
    await deps.onChanged?.().catch(() => undefined);
    return { name: metadata.name, description: metadata.description, revision: skill.revision, scripts: skill.scripts.length };
  } finally {
    if (path.dirname(stage) === root && path.basename(stage).startsWith(".github-import-")) {
      await fs.rm(stage, { recursive: true, force: true });
    }
  }
}

function importFailure(reply: FastifyReply, error: unknown) {
  const message = error instanceof z.ZodError ? "GitHub returned invalid metadata" :
    error instanceof Error ? error.message : "GitHub import failed";
  return fail(reply, 400, "SKILL_IMPORT_FAILED", message.slice(0, 320));
}

export function registerGitHubSkillRoutes(app: FastifyInstance, deps: Deps) {
  let installing = false;
  app.post("/api/v1/skills/github/preview", async (request, reply) => {
    if (!await operator(deps, request, reply)) return;
    const parsed = preview.safeParse(request.body);
    if (!parsed.success) return fail(reply, 400, "INVALID_INPUT", "Enter a GitHub repository URL.");
    try { return { ok: true, ...await discoverGitHubSkills(parsed.data.url, deps.fetcher) }; }
    catch (error) { return importFailure(reply, error); }
  });
  app.post("/api/v1/skills/github/install", async (request, reply) => {
    if (!await operator(deps, request, reply)) return;
    const parsed = install.safeParse(request.body);
    if (!parsed.success) return fail(reply, 400, "INVALID_INPUT", "Select a skill from the GitHub preview.");
    if (installing) return fail(reply, 409, "SKILL_IMPORT_BUSY", "Another import is already running.");
    installing = true;
    try { return reply.code(201).send({ ok: true, skill: await writeGitHubSkill(deps, parsed.data) }); }
    catch (error) { return importFailure(reply, error); }
    finally { installing = false; }
  });
}
