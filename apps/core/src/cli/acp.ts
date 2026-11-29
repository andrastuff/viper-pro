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

type AcpResult = { readonly result: unknown } | { readonly error: { readonly code: number; readonly message: string } };
type AcpMethod = (params: Record<string, unknown>, deps: AcpHandlerDeps) => Promise<AcpResult> | AcpResult;

const text = (value: unknown, fallback: string) => (typeof value === "string" ? value : fallback);

const METHODS: Readonly<Record<string, AcpMethod>> = {
  initialize: (_params, deps) => ({
    result: {
      protocolVersion: 1,
      agentInfo: { name: deps.agentName ?? "viper-pro", version: deps.agentVersion ?? "0.1.0" },
      capabilities: { prompt: true, cancel: Boolean(deps.cancelSession) },
    },
  }),
  "session/new": async (_params, deps) => ({ result: { sessionId: deps.createSession ? await deps.createSession() : `acp-${Date.now()}` } }),
  "session/prompt": async (params, deps) => {
    const prompt = text(params.prompt, "");
    if (!prompt.trim()) return { error: { code: -32602, message: "Missing params.prompt" } };
    const out = await deps.runPrompt({ sessionId: text(params.sessionId, "default"), prompt });
    return { result: { stopReason: "end_turn", text: out.text } };
  },
  "session/cancel": async (params, deps) => {
    await deps.cancelSession?.(text(params.sessionId, "default"));
    return { result: { cancelled: true } };
  },
};

/** Handles one JSON-RPC 2.0 ACP (Agent Client Protocol) request for IDE integration. */
export async function handleAcpRequest(req: AcpRequest, deps: AcpHandlerDeps): Promise<AcpResponse> {
  const id = req.id ?? null;
  try {
    const method = Object.hasOwn(METHODS, req.method) ? METHODS[req.method] : undefined;
    const outcome = method ? await method(req.params ?? {}, deps) : { error: { code: -32601, message: `Method not found: ${req.method}` } };
    return { jsonrpc: "2.0", id, ...outcome };
  } catch (err) {
    return { jsonrpc: "2.0", id, error: { code: -32000, message: err instanceof Error ? err.message : "Internal ACP error" } };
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
