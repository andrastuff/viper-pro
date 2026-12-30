// The same vendored agent loop in both arms. No HTTP host, durable account, shell or general-purpose MCP server.
import { randomUUID } from "node:crypto";
import { parseMessage, scopeFromAuthenticatedIdentity } from "viper-engine";
import { applySmartContext } from "../../src/runtime/smart-context.ts";
import { grade, sha } from "./code-fixtures.mjs";
const { runAgentLoop } = await import(new URL("./agent/runtime/run-loop.js", import.meta.resolve("viper-engine")));
export const budget = Object.freeze({ maxModelCalls: 6, maxOutputTokens: 1536, maxTotalTokens: 16000, maxDurationMs: 90000, maxToolCalls: 12 });
const clock = { now: Date.now };
export const modelId = "deepseek-v4.1-flash";
export const effort = "low";
export const variants = ["engine", "smart"];

export async function liveModel() {
  const { createProModelBinding, parseProModelConfig } = await import("../../src/models/binding.ts");
  const config = parseProModelConfig({ ...process.env, VIPER_MODEL_PROVIDER: "qwen", VIPER_QWEN_MODEL: modelId, VIPER_MODEL_MAX_RETRIES: "0" });
  const url = new URL(config.baseUrl);
  if (url.origin !== "https://dashscope-intl.aliyuncs.com" || config.model !== modelId) throw Error("Unexpected provider configuration");
  return createProModelBinding(config, clock, async () => effort, undefined, false);
}

const definitions = [
  ["os_file_read", "Read one file from this exercise.", ["path"]],
  ["os_file_write", "Replace one listed JS file with the full function declaration. No markdown.", ["path", "content"]],
  ["os_project_check", "Run public examples for cwd (core, ui or . for all).", ["cwd"]],
];
function tools(scope) {
  const connection = { id: "fixture", serverId: "os" };
  return definitions.map(([name, description, keys]) => ({
    alias: "os__" + name, context: { scope, connection },
    definition: { ref: { connectionId: connection.id, serverId: connection.serverId, name, definitionVersion: "v1" },
      description, inputSchema: { type: "object", required: keys, additionalProperties: false,
        properties: Object.fromEntries(keys.map(k => [k, { type: "string" }])) } },
  }));
}
const validator = { validate(schema, args) {
  const valid = Object.keys(args).length === schema.required.length &&
    schema.required.every(k => typeof args[k] === "string" && args[k].length <= 8192);
  return valid ? { ok: true } : { ok: false, message: "Use exactly the documented string arguments." };
} };

export function workspace(task) {
  const files = { ...task.files }, checked = new Map(), trace = [], denied = [];
  const paths = task.units.map(u => u.path);
  const permits = (name, args) => {
    if (name === "os_file_read") return Object.hasOwn(files, args.path);
    if (name === "os_file_write") return paths.includes(args.path);
    return name === "os_project_check" && (args.cwd === "." || paths.some(p => p.split("/")[0] === args.cwd));
  };
  const policy = { decide(tool, call) {
    if (permits(tool.definition.ref.name, call.arguments)) return "execute";
    denied.push(tool.definition.ref.name);
    return "reject";
  } };
  const mcp = { async callTool({ tool: { name }, arguments: args }) {
    if (!permits(name, args)) throw Error("Tool outside exercise");
    let data = { ok: true };
    if (name === "os_file_read") data = { ...data, path: args.path, content: files[args.path] };
    if (name === "os_file_write") {
      files[args.path] = args.content;
      checked.delete(args.path);
    }
    if (name === "os_project_check") {
      const result = grade(task, files, args.cwd);
      data = { ok: result.pass, cwd: args.cwd, exitCode: result.exitCode, note: result.note ?? "Public examples passed" };
      if (result.pass) for (const p of paths) if (args.cwd === "." || p.startsWith(args.cwd + "/")) checked.set(p, files[p]);
    }
    trace.push({ tool: name, target: args.path ?? args.cwd, ok: data.ok });
    return { status: "success", content: [], structuredContent: data };
  } };
  return { files, policy, mcp, trace, denied, verified: () => paths.every(p => checked.get(p) === files[p]) };
}

export function measuredUsage(events) {
  const sum = field => events.length && events.every(e => e.usage?.source === "provider" && Number.isFinite(e.usage[field]))
    ? events.reduce((n, e) => n + e.usage[field], 0) : null;
  return { calls: events.length, input: sum("inputTokens"), output: sum("outputTokens"),
    cacheRead: sum("cacheReadTokens"), cacheWrite: sum("cacheWriteTokens"), cost: null };
}

function prompt(task) {
  return ["Perbaiki bug JavaScript pada file di bawah. " + task.spec,
    "Tulis ulang fungsi solve(x) lengkap di setiap file .js dengan os_file_write, tanpa export, require, atau markdown.",
    "examples.json hanya baca, tiap baris [path,input,expected]. Jalankan os_project_check setelah edit untuk setiap paket atau cwd . untuk semua.",
    "Ada tes tersembunyi. Selesaikan dengan jawaban singkat. Semua file awal:", JSON.stringify(task.files)].join("\n");
}

export function classify(status, reason, grade) {
  if (reason === "deadline_exceeded" || status === "timeout") return "timeout";
  if (reason === "model_failure") return "provider";
  if (status !== "completed") return reason ?? status;
  if (grade.note === "timeout") return "grader_timeout";
  return grade.pass ? null : grade.note;
}

export async function trial(task, variant, n, binding, limits = budget) {
  if (!variants.includes(variant)) throw Error("Unknown arm");
  const runId = randomUUID(), scope = scopeFromAuthenticatedIdentity({ actorId: runId, appId: "viper-eval" });
  const space = workspace(task), events = [];
  // The engine bypasses all observation projections if context is undefined.
  const input = { scope, runId, conversationId: runId, model: binding.model, tools: tools(scope), context: {},
    maxModelCalls: limits.maxModelCalls, maxOutputTokens: limits.maxOutputTokens,
    limits: { maxDurationMs: limits.maxDurationMs, maxTotalTokens: limits.maxTotalTokens, maxToolCalls: limits.maxToolCalls },
    history: { scope, conversationId: runId, messages: [parseMessage({ id: "task", role: "user", content: [{ type: "text", text: prompt(task) }] })] } };
  let projections = 0, requestsWithNotes = 0;
  const model = { capabilities: binding.gateway.capabilities, generate: (request, options) => {
    if (variant === "smart" && !projections) throw Error("Projection disabled");
    if (request.messages.some(m => m.role === "tool" && m.content.some(b =>
      b.type === "text" && b.text.includes("[VERIFICATION PENDING]")))) requestsWithNotes++;
    return binding.gateway.generate(request, options);
  }, ...(variant === "smart" ? { projectObservations: messages => {
    projections++;
    return applySmartContext(messages).messages;
  } } : {}) };
  const started = performance.now();
  const run = await runAgentLoop(input, { model, clock, validator, policy: space.policy, mcp: space.mcp,
    ids: { next: () => randomUUID() }, onEvent: event => { if (event.type === "model_call_finished") events.push(event); } });
  const elapsedMs = Math.round(performance.now() - started);
  const result = grade(task, space.files);
  const diff = task.units.filter(u => space.files[u.path] !== u.source).map(u => ({
    path: u.path, before: sha(u.source), after: sha(space.files[u.path]),
    removed: u.source.split("\n").length - 1, added: space.files[u.path].trimEnd().split("\n").length,
  }));
  const usage = measuredUsage(events);
  return { suite: task.id, split: task.split, revision: task.revision, variant, n, runId, status: run.status, reason: run.reason,
    failure: classify(run.status, run.reason, result), modelFailures: events.filter(e => !e.ok).map(e => e.failureCode),
    retries: events.slice(0,-1).filter(e => !e.ok).length, elapsedMs, seconds: elapsedMs / 1000, usage,
    grade: result, verified: space.verified(), projections, requestsWithNotes, diff, toolCalls: space.trace.length,
    trace: space.trace, rejectedApprovals: space.denied.length };
}
