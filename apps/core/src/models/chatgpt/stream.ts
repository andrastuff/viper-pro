type ObjectValue = Record<string, unknown>;
const MAX_STREAM_BYTES = 8 * 1024 * 1024;

function eventData(block: string): string {
  return block.split(/\r?\n/).filter(line => line.startsWith("data:"))
    .map(line => line.slice(5).trimStart()).join("\n");
}

function parseEvent(block: string): ObjectValue | undefined {
  const data = eventData(block);
  if (!data || data === "[DONE]") return undefined;
  const value: unknown = JSON.parse(data);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid Responses stream event");
  return value as ObjectValue;
}

function complete(event: ObjectValue): unknown {
  if (event.type === "response.failed" || event.type === "response.incomplete" || event.type === "error") throw streamFailure(event);
  return event.type === "response.completed" ? event.response : undefined;
}

function safeErrorCode(value: unknown): string | undefined {
  return typeof value === "string" && /^[a-z0-9_.-]{1,64}$/i.test(value) ? value : undefined;
}

function streamFailure(event: ObjectValue) {
  const response = event.response && typeof event.response === "object" ? event.response as ObjectValue : {};
  const error = response.error && typeof response.error === "object" ? response.error as ObjectValue
    : event.error && typeof event.error === "object" ? event.error as ObjectValue : {};
  if (error.code === "subscription_sharing_usage_limit_exceeded" || error.code === "subscription_sharing_usage_unavailable")
    return new Error("ChatGPT plan usage limit reached");
  const code = safeErrorCode(error.code);
  return new Error(code ? `Responses request failed (${code})` : "Responses request failed");
}

/** Read through response.completed; an interrupted stream must never dispatch partial tool calls. */
export async function readCompletedResponse(response: Response, onEvent?: () => void | Promise<void>): Promise<unknown> {
  if (!response.ok) throw new Error(`Responses request failed (HTTP ${response.status})`);
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Empty Responses stream");
  const decoder = new TextDecoder(), state = { buffer: "", bytes: 0, result: undefined as unknown };
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      state.bytes += next.value.byteLength;
      if (state.bytes > MAX_STREAM_BYTES) throw new Error("Responses stream too large");
      state.buffer += decoder.decode(next.value, { stream: true });
      await consume(state, false, onEvent);
      if (state.result !== undefined) return state.result;
    }
    state.buffer += decoder.decode();
    await consume(state, true, onEvent);
    if (state.result === undefined) throw new Error("Responses stream ended before completion");
    return state.result;
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

async function consume(state: { buffer: string; result: unknown }, final = false, onEvent?: () => void | Promise<void>) {
  const blocks = state.buffer.split(/\r?\n\r?\n/);
  state.buffer = blocks.pop() ?? "";
  if (final && state.buffer) { blocks.push(state.buffer); state.buffer = ""; }
  for (const block of blocks) {
    const event = parseEvent(block);
    if (!event) continue;
    state.result = complete(event);
    await onEvent?.();
    if (state.result !== undefined) return;
  }
}
