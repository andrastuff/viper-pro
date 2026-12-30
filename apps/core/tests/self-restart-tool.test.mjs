import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerSelfRestartTool, DEFAULT_SELF_RESTART_PROMPT } from "../src/server/self-restart-tool.ts";
import { decideProTool } from "../src/runtime/tool-policy.ts";

const installation = path.resolve(fileURLToPath(new URL("../../../", import.meta.url)));

function getHandler(server) {
  const tools = server._registeredTools;
  const entry = tools instanceof Map ? tools.get("self_restart") : tools?.self_restart;
  assert.ok(entry, "self_restart tool should be registered");
  return entry.handler;
}

test("self_restart uses the installation and queues a requested follow-up after restart is accepted", async () => {
  const calls = [];
  const server = new McpServer({ name: "test", version: "1.0.0" });
  const fakeFollowups = {
    async create(scope, input) {
      calls.push({ kind: "followup", scope, input });
      return { id: "fu-123" };
    },
  };
  registerSelfRestartTool(server, {
    workspaceRoot: path.join(installation, "different-workspace"),
    followups: fakeFollowups,
    scope: { userId: "u1", conversationId: "c1" },
    runService: async (root, args) => {
      assert.equal(path.resolve(root), installation);
      calls.push({ kind: "service", args });
      return { exitCode: 0, stdout: `ok ${args.join(" ")}`, stderr: "" };
    },
  });

  const handler = getHandler(server);
  const res = await handler({ target: "all", autoFollowup: true, delaySeconds: 10, dryRun: false }, {});
  assert.equal(res.isError, undefined);
  assert.equal(res.structuredContent.ok, true);
  assert.equal(res.structuredContent.followup.scheduled, true);
  assert.equal(res.structuredContent.followup.id, "fu-123");
  assert.deepEqual(
    calls.map((c) => c.kind),
    ["service", "service", "followup"],
  );
  assert.deepEqual(calls[0].args, ["restart", "all", "--dry-run"]);
  assert.deepEqual(calls[1].args, ["restart", "all", "--delay", "10", "--wait-idle", "600"]);
  assert.ok(Date.parse(calls[2].input.at) >= Date.now() + 10_000);
  assert.equal(calls[2].input.prompt, DEFAULT_SELF_RESTART_PROMPT);
});

test("self_restart aborts before scheduling followup if dry-run fails", async () => {
  let followupCalled = false;
  const server = new McpServer({ name: "test", version: "1.0.0" });
  registerSelfRestartTool(server, {
    followups: {
      async create() {
        followupCalled = true;
        return { id: "fu-never" };
      },
    },
    scope: { userId: "u1", conversationId: "c1" },
    runService: async () => ({ exitCode: 1, stdout: "", stderr: "unverified process on :4400" }),
  });

  const handler = getHandler(server);
  const res = await handler({ target: "core", autoFollowup: true, delaySeconds: 10, dryRun: false }, {});
  assert.equal(res.isError, true);
  assert.equal(res.structuredContent.error.code, "DRY_RUN_FAILED");
  assert.equal(followupCalled, false);
});

test("a rejected restart leaves no follow-up and an unsupported follow-up does not cancel a restart", async () => {
  for (const exitCode of [1, 0]) {
    const calls = [];
    const server = new McpServer({ name: "test", version: "1.0.0" });
    registerSelfRestartTool(server, {
      scope: { actorId: "user", appId: "viper-pro" },
      followups: { async create() { calls.push("followup"); throw new Error("Provider does not support follow-up"); } },
      runService: async (_root, args) => {
        calls.push(args.includes("--dry-run") ? "dry" : "restart");
        return { exitCode: args.includes("--dry-run") ? 0 : exitCode, stdout: "", stderr: "" };
      },
    });
    const result = await getHandler(server)({ target: "all", autoFollowup: true, delaySeconds: 10, dryRun: false }, {});
    if (exitCode) {
      assert.deepEqual(calls, ["dry", "restart"]);
      assert.equal(result.structuredContent.error.code, "RESTART_FAILED");
    } else {
      assert.deepEqual(calls, ["dry", "restart", "followup"]);
      assert.equal(result.structuredContent.ok, true);
      assert.deepEqual(result.structuredContent.followup, { scheduled: false, warning: "Provider does not support follow-up" });
    }
  }
});

test("self_restart requires approval in tool-policy", () => {
  const config = { safeMode: false, requireDocker: false, workspacePython: { installPolicy: "manual" } };
  assert.equal(decideProTool(config, new Set(), "self_restart"), "requires_approval");
});

test("dry-run does not schedule a restart or follow-up", async () => {
  const server = new McpServer({ name: "test", version: "1.0.0" });
  const calls = [];
  registerSelfRestartTool(server, {
    scope: { actorId: "user", appId: "viper-pro" },
    followups: { async create() { throw new Error("unexpected follow-up"); } },
    runService: async (_root, args) => {
      calls.push(args);
      return { exitCode: 0, stdout: "", stderr: "" };
    },
  });
  const result = await getHandler(server)({ target: "ui", autoFollowup: true, delaySeconds: 10, dryRun: true }, {});
  assert.equal(result.structuredContent.dryRun, true);
  assert.deepEqual(calls, [["restart", "ui", "--dry-run"]]);
});

test("self_restart inputSchema documents constraints and defaults on all fields", () => {
  const server = new McpServer({ name: "test", version: "1.0.0" });
  registerSelfRestartTool(server, {});
  const tools = server._registeredTools;
  const entry = tools instanceof Map ? tools.get("self_restart") : tools?.self_restart;
  assert.ok(entry?.inputSchema, "inputSchema should be registered");
  const shape = entry.inputSchema.shape;
  for (const key of ["target", "autoFollowup", "followupPrompt", "delaySeconds", "dryRun", "whenBusy"]) {
    assert.ok(shape[key]?.description, `${key} should have a description`);
  }
  assert.match(shape.delaySeconds.description, /5\.\.60|>= 5/);
});

async function restartWith(args, activeRuns, meta = {}) {
  const server = new McpServer({ name: "test", version: "1.0.0" }), calls = [], asked = [];
  registerSelfRestartTool(server, {
    activeRuns: async runId => { asked.push(runId); if (activeRuns instanceof Error) throw activeRuns; return activeRuns; },
    runService: async (_root, serviceArgs) => { calls.push(serviceArgs); return { exitCode: 0, stdout: "", stderr: "" }; },
  });
  const result = await getHandler(server)({ target: "core", autoFollowup: false, delaySeconds: 10, dryRun: false, whenBusy: "wait", ...args }, { _meta: meta });
  return { result, restart: calls.find(call => !call.includes("--dry-run")), asked, text: result.content[0].text };
}

test("a restart waits for other active runs by default and says so", async () => {
  const { result, restart, asked, text } = await restartWith({}, 2, { "viper/runId": "run-me" });
  assert.deepEqual(asked, ["run-me"], "the calling run is not counted as other work");
  assert.deepEqual(restart.slice(-2), ["--wait-idle", "600"]);
  assert.equal(result.structuredContent.activeRuns, 2);
  assert.match(text, /2 other active run/);
  assert.match(text, /skipped/);
});

test("only an explicit interrupt stops active runs, and a UI restart never waits for them", async () => {
  const interrupt = await restartWith({ whenBusy: "interrupt" }, 1);
  assert.ok(!interrupt.restart.includes("--wait-idle"));
  assert.match(interrupt.text, /will be interrupted/);
  const ui = await restartWith({ target: "ui" }, 1);
  assert.ok(!ui.restart.includes("--wait-idle"));
  assert.deepEqual(ui.asked, []);
});

test("an unreadable run list does not block the request: the worker checks again before it stops core", async () => {
  const { result, restart } = await restartWith({}, new Error("database is locked"));
  assert.equal(result.structuredContent.ok, true);
  assert.equal(result.structuredContent.activeRuns, undefined);
  assert.ok(restart.includes("--wait-idle"));
  assert.equal((await restartWith({ dryRun: true }, 3)).result.structuredContent.activeRuns, 3);
});
