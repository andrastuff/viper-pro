import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";

/** A tool as the server lists it, reduced to what the owner needs to decide (name, text, the server's own hints). */
export interface ProbedTool {
  readonly name: string;
  readonly title?: string;
  readonly description?: string;
  readonly readOnly: boolean;
  readonly destructive: boolean;
}
export type ProbeResult =
  | { readonly ok: true; readonly tools: readonly ProbedTool[] }
  | { readonly ok: false; readonly code: "auth_required" | "unreachable"; readonly message: string };

const MAX_PAGES = 10;
const MAX_TOOLS = 500;

/** 401/403 from the server: it wants a login (standard MCP OAuth), not a broken URL. */
function needsLogin(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /\b(401|403)\b|unauthorized|forbidden|invalid_token/i.test(text);
}

type ListedTool = { name: string; title?: string | undefined; description?: string | undefined;
  annotations?: { readOnlyHint?: boolean | undefined; destructiveHint?: boolean | undefined; title?: string | undefined } | undefined };

function toolOf(tool: ListedTool): ProbedTool {
  const title = tool.title ?? tool.annotations?.title;
  return { name: tool.name, ...(title ? { title } : {}), ...(tool.description ? { description: tool.description.slice(0, 300) } : {}),
    readOnly: tool.annotations?.readOnlyHint === true, destructive: tool.annotations?.destructiveHint === true };
}

async function listWith(transport: Transport, timeoutMs: number): Promise<ProbedTool[]> {
  const client = new Client({ name: "viper-pro-connector", version: "1.0.0" });
  try {
    await client.connect(transport, { timeout: timeoutMs });
    const tools: ProbedTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES && tools.length < MAX_TOOLS; page += 1) {
      const result = await client.listTools(cursor ? { cursor } : {}, { timeout: timeoutMs });
      tools.push(...result.tools.map(toolOf));
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    return tools.slice(0, MAX_TOOLS);
  } finally { await client.close().catch(() => undefined); }
}

/**
 * Lists a remote MCP server's tools the standard way: Streamable HTTP first, then the older SSE transport. Used to show
 * the owner what a connector offers; the engine discovers tools on its own for runs.
 */
export async function probeMcpTools(url: string, bearer?: string, timeoutMs = 10_000): Promise<ProbeResult> {
  const requestInit = bearer ? { headers: { Authorization: `Bearer ${bearer}` } } : undefined;
  const target = new URL(url);
  let first: unknown;
  for (const make of [
    () => new StreamableHTTPClientTransport(target, requestInit ? { requestInit } : undefined),
    () => new SSEClientTransport(target, requestInit ? { requestInit } : undefined),
  ]) {
    try { return { ok: true, tools: await listWith(make(), timeoutMs) }; }
    catch (error) {
      if (needsLogin(error)) return { ok: false, code: "auth_required", message: "Server meminta login (OAuth). Dukungan login konektor menyusul di tahap berikutnya." };
      first ??= error;
    }
  }
  const detail = first instanceof Error ? first.message.slice(0, 200) : "tidak ada respons";
  return { ok: false, code: "unreachable", message: `Server MCP tidak bisa dihubungi: ${detail}` };
}
