import vm from "node:vm";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { RpcToolHandler } from "../python/rpc-bridge.js";

export const MAX_BATCH_CALLS = 20;
export const DEFAULT_CODE_MODE_TIMEOUT_MS = 10_000;
export const MAX_CODE_MODE_TIMEOUT_MS = 30_000;

export interface BatchStep {
  readonly id?: string | undefined;
  readonly tool: string;
  readonly args?: Record<string, unknown> | undefined;
  readonly continueOnError?: boolean | undefined;
}

export interface BatchStepResult {
  readonly id: string;
  readonly tool: string;
  readonly ok: boolean;
  readonly data?: unknown;
  readonly error?: string;
}

function resolveRefPath(root: unknown, pathParts: readonly string[]): unknown {
  let cur: unknown = root;
  for (const part of pathParts) {
    if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function interpolateValue(value: unknown, byId: ReadonlyMap<string, unknown>, byIndex: readonly unknown[]): unknown {
  if (typeof value === "string" && value.startsWith("$ref:")) {
    const parts = value.slice(5).split(".");
    const targetKey = parts[0] ?? "";
    const rest = parts.slice(1);
    if (/^\d+$/.test(targetKey)) {
      return resolveRefPath(byIndex[Number(targetKey)], rest);
    }
    return resolveRefPath(byId.get(targetKey), rest);
  }
  if (Array.isArray(value)) return value.map((item) => interpolateValue(item, byId, byIndex));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = interpolateValue(v, byId, byIndex);
    }
    return out;
  }
  return value;
}

/** One batch step: the handler's result, or a failed result (unknown tool or thrown error). Either way the step's index slot is filled for later `$ref:`s. */
async function runBatchStep(step: BatchStep, index: number, handlers: Readonly<Record<string, RpcToolHandler>>,
  byId: Map<string, unknown>, byIndex: unknown[]): Promise<BatchStepResult> {
  const id = step.id ?? String(index);
  const handler = Object.hasOwn(handlers, step.tool) ? handlers[step.tool] : undefined;
  if (!handler) {
    byIndex.push(undefined);
    return { id, tool: step.tool, ok: false, error: `Unknown tool: ${step.tool}` };
  }
  try {
    const data = await handler(interpolateValue(step.args ?? {}, byId, byIndex) as Record<string, unknown>);
    byId.set(id, data);
    byIndex.push(data);
    return { id, tool: step.tool, ok: true, data };
  } catch (err) {
    byIndex.push(undefined);
    return { id, tool: step.tool, ok: false, error: err instanceof Error ? err.message : "Tool execution failed" };
  }
}

/**
 * Executes a multi-tool batch macro in a single turn, supporting `$ref:<id|index>.<field>`
 * value passing between steps without extra LLM round-trips.
 */
export async function runToolBatch(
  steps: readonly BatchStep[],
  handlers: Readonly<Record<string, RpcToolHandler>>,
): Promise<{ readonly ok: boolean; readonly results: readonly BatchStepResult[]; readonly durationMs: number }> {
  if (steps.length > MAX_BATCH_CALLS) {
    throw new Error(`Batch exceeds maximum of ${MAX_BATCH_CALLS} tool calls`);
  }
  const started = Date.now();
  const results: BatchStepResult[] = [];
  const byId = new Map<string, unknown>();
  const byIndex: unknown[] = [];

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    const result = await runBatchStep(step, i, handlers, byId, byIndex);
    results.push(result);
    if (!result.ok && !step.continueOnError) return { ok: false, results, durationMs: Date.now() - started };
  }

  return { ok: true, results, durationMs: Date.now() - started };
}

/** A context with only `callTool`, a bounded `log` and a few safe built-ins; string and wasm code generation are off. */
function createCodeModeContext(callTool: (name: string, args?: Record<string, unknown>) => Promise<unknown>, logs: string[]) {
  return vm.createContext(
    {
      callTool,
      log: (...items: unknown[]) => {
        if (logs.length < 50) logs.push(items.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
      },
      JSON,
      Math,
      Array,
      Object,
      String,
      Number,
      Boolean,
      Promise,
    },
    { codeGeneration: { strings: false, wasm: false } },
  );
}

/**
 * Executes a short async JavaScript snippet in a restricted `node:vm` sandbox with
 * `callTool(name, args)`, `log(...)`, and bounded tool-call & timeout limits.
 */
export async function runJsCodeMode(
  code: string,
  handlers: Readonly<Record<string, RpcToolHandler>>,
  options?: { readonly maxToolCalls?: number; readonly timeoutMs?: number },
): Promise<{ readonly ok: boolean; readonly result?: unknown; readonly logs: readonly string[]; readonly toolCalls: number; readonly durationMs: number; readonly error?: string }> {
  const maxCalls = Math.max(1, Math.min(MAX_BATCH_CALLS, options?.maxToolCalls ?? MAX_BATCH_CALLS));
  const timeoutMs = Math.max(100, Math.min(MAX_CODE_MODE_TIMEOUT_MS, options?.timeoutMs ?? DEFAULT_CODE_MODE_TIMEOUT_MS));
  const started = Date.now();
  const logs: string[] = [];
  let toolCalls = 0;

  const callTool = async (name: string, args: Record<string, unknown> = {}) => {
    if (toolCalls >= maxCalls) throw new Error(`Code Mode exceeded max tool calls (${maxCalls})`);
    const handler = Object.hasOwn(handlers, name) ? handlers[name] : undefined;
    if (!handler) throw new Error(`Unknown tool: ${name}`);
    toolCalls += 1;
    return handler(args);
  };

  const sandbox = createCodeModeContext(callTool, logs);

  const wrapped = `(async () => {\n${code}\n})()`;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const script = new vm.Script(wrapped);
    const execPromise = script.runInContext(sandbox, { timeout: timeoutMs }) as Promise<unknown>;
    const rawResult = await Promise.race([
      execPromise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Code Mode timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
    const result = rawResult === undefined ? undefined : (JSON.parse(JSON.stringify(rawResult)) as unknown);
    return { ok: true, result, logs, toolCalls, durationMs: Date.now() - started };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Code Mode execution failed",
      logs,
      toolCalls,
      durationMs: Date.now() - started,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Registers `viper_batch_tools` and `viper_code_mode` on an MCP server for single-turn multi-tool chaining. */
export function registerCodeModeTools(server: McpServer, handlers: Readonly<Record<string, RpcToolHandler>>): void {
  server.registerTool(
    "viper_batch_tools",
    {
      description: "Execute up to 20 tool calls in a single turn with `$ref:<stepId|index>.<field>` chaining.",
      inputSchema: z.object({
        steps: z.array(z.object({
          id: z.string().min(1).max(32).optional(),
          tool: z.string().min(1).max(80),
          args: z.record(z.string(), z.unknown()).optional(),
          continueOnError: z.boolean().optional(),
        }).strict()).min(1).max(MAX_BATCH_CALLS),
      }).strict(),
    },
    async (args) => {
      const out = await runToolBatch(args.steps, handlers);
      return {
        structuredContent: { kind: "viper_batch_tools_v1", ...out },
        content: [{ type: "text" as const, text: JSON.stringify(out, null, 2) }],
      };
    },
  );

  server.registerTool(
    "viper_code_mode",
    {
      description: "Run an async JS snippet in a restricted VM sandbox with `await callTool(name, args)` to chain/aggregate multiple tools in one turn.",
      inputSchema: z.object({
        code: z.string().min(1).max(16_384),
        timeoutMs: z.number().int().min(100).max(MAX_CODE_MODE_TIMEOUT_MS).optional(),
      }).strict(),
    },
    async (args) => {
      const out = await runJsCodeMode(args.code, handlers, {
        ...(args.timeoutMs !== undefined ? { timeoutMs: args.timeoutMs } : {}),
      });
      return {
        structuredContent: { kind: "viper_code_mode_v1", ...out },
        content: [{ type: "text" as const, text: JSON.stringify(out, null, 2) }],
      };
    },
  );
}
