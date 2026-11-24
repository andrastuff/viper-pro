import path from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createOsMcpServerInstance } from "./os-mcp-server.js";
import { SkillLoader } from "../skills/loader.js";
import { appRoot } from "../config/app-root.js";

async function main() {
  const root = appRoot(process.env);
  const skillsDir = path.join(root, "apps", "core", "skills");
  const loader = new SkillLoader(skillsDir);
  await loader.loadAll().catch(() => []);

  const server = createOsMcpServerInstance({
    workspaceRoot: root,
    skills: {
      loaderRef: loader,
      refresh: () => loader.refresh(),
    } as unknown as import("../skills/index.js").SkillEngine,
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(`Viper MCP server error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
