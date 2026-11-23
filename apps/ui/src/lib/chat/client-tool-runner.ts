import type { ClientToolOutcome, ClientToolRequest, ViperClient } from "@/lib/viper/client";
import type { ChatMessage, ToolStatus } from "./types";
import { toolActivity } from "./http-mapping";

/** Tools this client can run when the model asks (embed panel: read_page). */
export interface ClientToolHandlers {
  readonly names: readonly string[];
  run(name: string, args: Readonly<Record<string, unknown>>): Promise<ClientToolOutcome>;
}

/**
 * Answers `client_tool.request` frames: once per tool call (the engine re-sends until answered), shows the
 * activity chip while it works, and always answers (an error outcome when the handler fails).
 */
export class ClientToolRunner {
  private readonly handled = new Set<string>();

  constructor(private readonly api: ViperClient, private readonly handlers: ClientToolHandlers,
    private readonly activity: (toolCallId: string, name: string, status: ToolStatus) => void) {}

  get names(): readonly string[] { return this.handlers.names; }

  handle(request: ClientToolRequest): void {
    const key = `${request.runId}:${request.toolCallId}`;
    if (this.handled.has(key)) return;
    this.handled.add(key);
    void this.answer(request);
  }

  private async answer(request: ClientToolRequest): Promise<void> {
    this.activity(request.toolCallId, request.name, "running");
    const outcome: ClientToolOutcome = this.handlers.names.includes(request.name)
      ? await this.handlers.run(request.name, request.arguments).catch(() => ({ outcome: "error" as const, message: "Halaman tidak dapat dibaca.", code: "failed" as const }))
      : { outcome: "error", message: "Tool ini tidak tersedia di klien ini.", code: "unavailable" };
    await this.api.submitClientResult(request.runId, request.toolCallId, outcome).catch(() => undefined);
    this.activity(request.toolCallId, request.name, outcome.outcome === "success" ? "succeeded" : "failed");
  }
}

/** The chip for a client tool on the live answer: added once, then its status follows the work. */
export function withClientActivity(message: ChatMessage, id: string, name: string, status: ToolStatus): ChatMessage {
  const tools = message.tools.some((tool) => tool.id === id)
    ? message.tools.map((tool) => (tool.id === id ? { ...tool, status } : tool))
    : [...message.tools, toolActivity(id, `client__${name}`, status)];
  return { ...message, tools };
}
