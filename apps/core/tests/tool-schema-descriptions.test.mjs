import test from "node:test";
import assert from "node:assert/strict";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerClaimTools } from "../src/coordination/mcp.ts";
import { registerWorkspaceTools } from "../src/workspace/mcp.ts";
import { progressBody } from "../src/workspace/progress.ts";
import { createOsMcpServerInstance } from "../src/server/os-mcp-server.ts";

function getRegisteredTools(server) {
  const tools = server._registeredTools;
  return tools instanceof Map ? [...tools.entries()] : Object.entries(tools ?? {});
}

function assertAllFieldsDescribed(toolName, schema) {
  const shape = schema?.shape;
  if (!shape) return;
  for (const [field, zodType] of Object.entries(shape)) {
    assert.ok(
      typeof zodType?.description === "string" && zodType.description.trim().length > 0,
      `${toolName}.${field} must have a non-empty .describe()`,
    );
  }
}

test("coordination tools document all inputSchema fields", () => {
  const server = new McpServer({ name: "test", version: "1.0.0" });
  registerClaimTools(server, {});
  for (const [name, entry] of getRegisteredTools(server)) {
    assertAllFieldsDescribed(name, entry.inputSchema);
  }
});

test("workspace and progress tools document all inputSchema fields", () => {
  const server = new McpServer({ name: "test", version: "1.0.0" });
  registerWorkspaceTools(server, { store: {} }, { actorId: "u1", tenantId: "t1" }, "ws-1", process.cwd());
  for (const [name, entry] of getRegisteredTools(server)) {
    if (name.startsWith("workspace_") || name.startsWith("progress_")) {
      assertAllFieldsDescribed(name, entry.inputSchema);
    }
  }
  assertAllFieldsDescribed("progressBody", progressBody);
});

test("os_mcp_reload documents all inputSchema fields", () => {
  const server = createOsMcpServerInstance({});
  const entry = getRegisteredTools(server).find(([name]) => name === "os_mcp_reload")?.[1];
  assert.ok(entry, "os_mcp_reload should be registered");
  assertAllFieldsDescribed("os_mcp_reload", entry.inputSchema);
});
