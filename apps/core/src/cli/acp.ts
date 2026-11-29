import readline from "node:readline";

export interface AcpRequest {
  readonly jsonrpc?: string;
  readonly id?: string | number | null;
  readonly method: string;
  readonly params?: Record<string, unknown>;
}

export interface AcpResponse {
  readonly jsonrpc: "2.0";
  readonly id: string | number | null;
  readonly result?: unknown;
  readonly error?: { readonly code: number; readonly message: string };
}

export interface AcpHandlerDeps {
  readonly agentName?: string;
  readonly agentVersion?: string;
  readonly createSession?: () => Promise<string> | string;
  readonly runPrompt: (input: { readonly sessionId: string; readonly prompt: string }) => Promise<{ readonly text: string }>;
  readonly cancelSession?: (sessionId: string) => Promise<void> | void;
}

/** Handles one JSON-RPC 2.0 ACP (Agent Client Protocol) request for IDE integration. */
export async function handleAcpRequest(req: AcpRequest, deps: AcpHandlerDeps): Promise<AcpResponse> {
  const id = req.id ?? null;
  const params = req.params ?? {};
  try {
    if (req.method === "initialize") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: 1,
          agentInfo: { name: deps.agentName ?? "viper-pro", version: deps.agentVersion ?? "0.1.0" },
          capabilities: { prompt: true, cancel: Boolean(deps.cancelSession) },
        },
      };
    }
    if (req.method === "session/new") {
      const sessionId = deps.createSession ? await deps.createSession() : `acp-${Date.now()}`;
      return { jsonrpc: "2.0", id, result: { sessionId } };
    }
    if (req.method === "session/prompt") {
      const sessionId = typeof params.sessionId === "string" ? params.sessionId : "default";
      const prompt = typeof params.prompt === "string" ? params.prompt : "";
      if (!prompt.trim()) {
        return { jsonrpc: "2.0", id, error: { code: -32602, message: "Missing params.prompt" } };
      }
      const out = await deps.runPrompt({ sessionId, prompt });
      return { jsonrpc: "2.0", id, result: { stopReason: "end_turn", text: out.text } };
    }
    if (req.method === "session/cancel") {
      const sessionId = typeof params.sessionId === "string" ? params.sessionId : "default";
      await deps.cancelSession?.(sessionId);
      return { jsonrpc: "2.0", id, result: { cancelled: true } };
    }
    return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${req.method}` } };
  } catch (err) {
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32000, message: err instanceof Error ? err.message : "Internal ACP error" },
    };
  }
}

/** Starts an NDJSON stdio ACP server for terminal/IDE clients. */
export function startAcpStdioServer(deps: AcpHandlerDeps): { close: () => void } {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    void (async () => {
      try {
        const req = JSON.parse(trimmed) as AcpRequest;
        const res = await handleAcpRequest(req, deps);
        process.stdout.write(`${JSON.stringify(res)}\n`);
      } catch {
        const errRes: AcpResponse = { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } };
        process.stdout.write(`${JSON.stringify(errRes)}\n`);
      }
    })();
  });
  return { close: () => rl.close() };
}
