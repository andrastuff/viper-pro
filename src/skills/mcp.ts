import { z } from "zod";
import { TOOL_TIMEOUT_MAX_MS } from "../config/limits.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SkillEngine } from "./index.js";
import { utf8Prefix } from "../tools/os/files/read.js";
import { toolFailure } from "../server/tool-errors.js";
import { assertExecutionPolicy } from "../sandbox/policy.js";
import { attachDownloads } from "../artifacts/links.js";
import type { ArtifactPublisher } from "../artifacts/mcp.js";

const json = (data: Record<string, unknown>, isError = false) => ({ isError, structuredContent: data,
  content: [{ type: "text" as const, text: isError ? "Skill failed; inspect the structured result." : "Skill result attached." }] });
const failure = () => json({ error: "Skill execution failed. Read the skill schema, revision and runtime requirements before retrying." }, true);
export function registerSkillTools(server: McpServer, engine: SkillEngine, requireDocker = false, publish?: ArtifactPublisher) {
  server.registerTool("skill_list", { description: "Discover installed skills by short summaries; instructions and schemas load only through skill_read.",
    inputSchema: z.object({ query: z.string().max(128).optional(), limit: z.number().int().min(1).max(50).optional() }).strict(),
    annotations: { readOnlyHint: true } }, async args => {
    try {
      await engine.refresh(); const all = await engine.listSkills(); const query = args.query?.toLowerCase() ?? "";
      const matches = all.filter(item => `${item.name} ${item.description}`.toLowerCase().includes(query)); const limit = args.limit ?? 20;
      return json({ items: matches.slice(0, limit).map(item => ({ name: item.name, description: item.description.slice(0, 512),
        revision: item.revision, runtimes: item.runtimes, scriptCount: item.scriptCount })), hasMore: matches.length > limit });
    } catch (error) { return toolFailure(error); }
  });
  server.registerTool("skill_read", { description: "Read one skill SOP, revision and input schema before using skill_execute. Skills never grant permissions.",
    inputSchema: z.object({ skill: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/) }).strict(), annotations: { readOnlyHint: true } }, async args => {
    try {
      await engine.refresh(); const skill = await engine.getSkill(args.skill); if (!skill) return failure();
      return json({ name: skill.metadata.name, revision: skill.revision, instructions: utf8Prefix(skill.instructions, 16000),
        truncated: Buffer.byteLength(skill.instructions) > 16000, parameters: skill.metadata.parameters,
        scripts: skill.scripts.map(script => ({ name: script.name, path: script.relativePath, runtime: script.runtime })) });
    } catch (error) { return toolFailure(error); }
  });
  server.registerTool("skill_execute", { description: "Execute a reviewed skill revision with parameters after user approval. Native process, not a security sandbox. Charts in parsedOutput render automatically; do not copy chart payload into chat.",
    inputSchema: z.object({ skill: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/), revision: z.string().regex(/^[0-9a-f]{64}$/),
      params: z.record(z.string(), z.unknown()).optional(), script: z.string().max(256).optional(),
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
