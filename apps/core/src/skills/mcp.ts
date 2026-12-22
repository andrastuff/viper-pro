import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { hostError } from "../server/error-taxonomy.js";
import { TOOL_TIMEOUT_MAX_MS } from "../config/limits.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SkillEngine } from "./index.js";
import { utf8Prefix } from "../tools/os/files/read.js";
import { toolFailure } from "../server/tool-errors.js";
import { assertExecutionPolicy } from "../sandbox/policy.js";
import { attachDownloads } from "../artifacts/links.js";
import type { ArtifactPublisher } from "../artifacts/mcp.js";
import { commitSkillProposal, dryRunSkillScript, patchSkill } from "./toolmaker.js";
import { findSkills } from "./recommend.js";

const json = (data: Record<string, unknown>, isError = false) => ({ isError, structuredContent: data,
  content: [{ type: "text" as const, text: isError ? "Skill failed; inspect the structured result." : "Skill result attached." }] });
const failure = () => json({ error: hostError("SKILL_FAILED") }, true);
function registerCoreSkillTools(server: McpServer, engine: SkillEngine, requireDocker = false, publish?: ArtifactPublisher) {
  server.registerTool("skill_list", { description: "Discover installed skills by short summaries; instructions and schemas load only through skill_read.",
    inputSchema: z.object({ query: z.string().max(128).optional(), limit: z.number().int().min(1).max(50).optional() }).strict(),
    annotations: { readOnlyHint: true } }, async args => {
    try {
      const catalog = await engine.loaderRef.catalog();
      const limit = args.limit ?? 20;
      const found = findSkills(catalog, args.query ?? "");
      const items = found.slice(0, limit).map(item => ({ name: item.name, description: item.description.slice(0, 512) }));
      // total/catalogSize let the model answer "how many skills" from one call; without them it dug through the shell and a failed
      // side command turned a correct run into `partial` (A/B 2026-12-22, task K2).
      return json({ items, hasMore: found.length > limit, total: found.length, catalogSize: catalog.size, diagnostics: catalog.diagnostics });
    } catch (error) { return toolFailure(error); }
  });
  server.registerTool("skill_read", { description: "Read one skill SOP, revision and schema, or read a specific file inside the skill (e.g. references/guide.md).",
    inputSchema: z.object({ skill: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/), file: z.string().max(128).optional() }).strict(),
    annotations: { readOnlyHint: true } }, async args => {
    try {
      const skill = await engine.loaderRef.loadSelected(args.skill); if (!skill) return failure();
      if (args.file) {
        const filePath = path.resolve(skill.skillDir, path.normalize(args.file).replace(/\\/g, "/"));
        if (!filePath.startsWith(skill.skillDir + path.sep)) throw new Error("Invalid file path");
        const fileContent = await fs.readFile(filePath, "utf8");
        return json({ skill: skill.metadata.name, file: args.file, content: utf8Prefix(fileContent, 16000) });
      }
      return json({ name: skill.metadata.name, revision: skill.revision, skillDir: skill.skillDir,
        instructions: utf8Prefix(skill.instructions, 16000),
        truncated: Buffer.byteLength(skill.instructions) > 16000, parameters: skill.metadata.parameters,
        scripts: skill.scripts.map(script => ({ name: script.name, path: script.relativePath, absolutePath: script.absolutePath, runtime: script.runtime })) });
    } catch (error) { return toolFailure(error); }
  });
  server.registerTool("skill_execute", { description: "Execute a reviewed skill revision after user approval. Native process, not a security sandbox. Pass `params` for skills that read VIPER_SKILL_PARAMS, or `args` (CLI argv appended after the script) for flag-based scripts such as ssh-remote-exec. Charts in parsedOutput render automatically; do not copy chart payload into chat.",
    inputSchema: z.object({ skill: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/), revision: z.string().regex(/^[0-9a-f]{64}$/),
      params: z.record(z.string(), z.unknown()).optional(), script: z.string().max(256).optional(),
      args: z.array(z.string().max(1024)).max(64).optional().describe("Arguments passed to the script. SQL skills do not support this field."),
      timeoutMs: z.number().int().min(1000).max(TOOL_TIMEOUT_MAX_MS).optional() }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: true } }, async (args, extra) => {
    try {
      assertExecutionPolicy("skill_execute", requireDocker);
      const result = await engine.execute({ ...args, signal: extra.signal });
      const linked = publish && result.parsedOutput !== undefined ? await attachDownloads(result.parsedOutput, publish) : undefined;
      return json({ kind: "viper_skill_result_v1", skill: result.skill, script: result.script, runtime: result.runtime,
        exitCode: result.exitCode, timedOut: result.timedOut, cancelled: result.cancelled, truncated: result.truncated,
        ...(result.parsedOutput === undefined ? { stdout: result.stdout } : { parsedOutput: linked?.result ?? result.parsedOutput }),
        ...(linked?.downloads.length ? { downloads: linked.downloads } : {}), stderr: result.stderr }, result.exitCode !== 0);
    } catch (error) { return toolFailure(error); }
  });
}

function registerToolmakerTools(server: McpServer, engine: SkillEngine, requireDocker: boolean, onCommitted?: () => Promise<unknown>) {
  if (!requireDocker) server.registerTool("skill_dryrun", { description: "With approval, test a newly authored script in a temporary directory on the host. For container-isolated testing, use managed Python.",
    inputSchema: z.object({
      runtime: z.enum(["python", "node", "powershell", "bash"]),
      scriptContent: z.string().max(65536),
      fileName: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/).optional(),
      testInput: z.string().max(16000).optional(),
      timeoutMs: z.number().int().min(1000).max(30000).optional(),
    }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: true } }, async args => {
    try {
      const res = await dryRunSkillScript(args);
      return json({ kind: "skill_dryrun_result_v1", ...res }, !res.ok);
    } catch (error) { return toolFailure(error); }
  });
  server.registerTool("skill_propose", { description: "Autonomous Toolmaker: Propose a new reusable skill to be permanently installed into the Viper Pro Skill Catalog. Requires user approval. On approval, saves the skill files and refreshes the catalog.",
    inputSchema: z.object({
      name: z.string().regex(/^[a-z0-9][a-z0-9_-]{1,63}$/),
      description: z.string().min(5).max(512),
      instructions: z.string().min(10).max(32768),
      tags: z.array(z.string().max(32)).max(10).optional(),
      scripts: z.record(z.string(), z.string()).optional(),
      explanation: z.string().min(5).max(1024),
    }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: true } }, async args => {
    try {
      const res = await commitSkillProposal(engine.skillsDir, args, engine.loaderRef);
      if (onCommitted) await onCommitted().catch(() => {});
      return json({ kind: "skill_proposal_accepted_v1", ...res });
    } catch (error) { return toolFailure(error); }
  });
  server.registerTool("skill_patch", { description: "Self-Improvement: Update an existing skill with new lessons learned (pitfalls, rules, procedure) or write a reference/script file (e.g. references/tabular-classification.md). Returns the self-improvement review notice.",
    inputSchema: z.object({
      skill: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
      pitfall: z.string().max(2048).optional(),
      rule: z.string().max(2048).optional(),
      procedure: z.string().max(8192).optional(),
      file: z.object({ path: z.string().max(128), content: z.string().max(65536) }).optional(),
      explanation: z.string().max(1024).optional(),
    }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: true } }, async args => {
    try {
      const res = await patchSkill(engine.skillsDir, args, engine.loaderRef);
      if (onCommitted) await onCommitted().catch(() => {});
      return json({ kind: "skill_patch_result_v1", ...res });
    } catch (error) { return toolFailure(error); }
  });
}

export function registerSkillTools(server: McpServer, engine: SkillEngine, requireDocker = false, publish?: ArtifactPublisher, onCommitted?: () => Promise<unknown>, operator = true) {
  registerCoreSkillTools(server, engine, requireDocker, publish);
  if (operator) registerToolmakerTools(server, engine, requireDocker, onCommitted);
}
