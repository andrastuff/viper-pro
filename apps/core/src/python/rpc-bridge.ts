import crypto from "node:crypto";
import http from "node:http";

export type RpcToolHandler = (args: Record<string, unknown>) => Promise<unknown>;

export interface ToolRpcServer {
  readonly url: string;
  readonly token: string;
  close(): Promise<void>;
}

const MAX_BODY_BYTES = 1024 * 1024;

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

    let raw = "";
    for await (const chunk of req) {
      raw += String(chunk);
      if (raw.length > MAX_BODY_BYTES) return send(413, { ok: false, error: "payload_too_large" });
    }
    try {
      const parsed = JSON.parse(raw || "{}") as { tool?: string; args?: Record<string, unknown> };
      const toolName = parsed.tool?.trim() ?? "";
      const handler = handlers[toolName];
      if (!handler) return send(404, { ok: false, error: `unknown_tool:${toolName}` });
      const data = await handler(parsed.args ?? {});
      return send(200, { ok: true, data });
    } catch (err) {
      return send(500, { ok: false, error: err instanceof Error ? err.message : "rpc_failed" });
    }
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
