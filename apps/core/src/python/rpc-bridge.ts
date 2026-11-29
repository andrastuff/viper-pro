import crypto from "node:crypto";
import http from "node:http";

export type RpcToolHandler = (args: Record<string, unknown>) => Promise<unknown>;

export interface ToolRpcServer {
  readonly url: string;
  readonly token: string;
  close(): Promise<void>;
}

const MAX_BODY_BYTES = 1024 * 1024;

/** The request body as text, or undefined once it grows past the limit. */
async function readBody(req: AsyncIterable<unknown>): Promise<string | undefined> {
  let raw = "";
  for await (const chunk of req) {
    raw += String(chunk);
    if (raw.length > MAX_BODY_BYTES) return undefined;
  }
  return raw;
}

/** Runs the named tool with the given args. Only the handlers passed in are tools (not inherited object members). */
async function callTool(handlers: Readonly<Record<string, RpcToolHandler>>, raw: string): Promise<{ readonly status: number; readonly body: unknown }> {
  try {
    const parsed = JSON.parse(raw || "{}") as { tool?: string; args?: Record<string, unknown> };
    const toolName = parsed.tool?.trim() ?? "";
    const handler = Object.hasOwn(handlers, toolName) ? handlers[toolName] : undefined;
    if (!handler) return { status: 404, body: { ok: false, error: `unknown_tool:${toolName}` } };
    return { status: 200, body: { ok: true, data: await handler(parsed.args ?? {}) } };
  } catch (err) {
    return { status: 500, body: { ok: false, error: err instanceof Error ? err.message : "rpc_failed" } };
  }
}

/**
 * Starts an authenticated loopback HTTP RPC bridge so programmatic Python scripts (`execute_code`)
 * can invoke Viper tools locally within a single LLM turn without flooding the context window.
 */
export async function startToolRpcServer(handlers: Readonly<Record<string, RpcToolHandler>>): Promise<ToolRpcServer> {
  const token = crypto.randomBytes(24).toString("hex");
  const server = http.createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.headers["x-viper-rpc-token"] !== token) return send(401, { ok: false, error: "unauthorized" });
    if (req.method !== "POST" || req.url !== "/call") return send(404, { ok: false, error: "not_found" });
    const raw = await readBody(req);
    if (raw === undefined) return send(413, { ok: false, error: "payload_too_large" });
    const outcome = await callTool(handlers, raw);
    return send(outcome.status, outcome.body);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Failed to bind ToolRpcServer");

  return {
    url: `http://127.0.0.1:${addr.port}/call`,
    token,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
