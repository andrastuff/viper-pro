export interface RawMessage {
  readonly role: string;
  readonly content: string | readonly { readonly type: string; readonly text?: string; readonly name?: string; readonly input?: unknown }[];
}

export interface ShareGptTurn {
  readonly from: "human" | "gpt" | "system" | "tool";
  readonly value: string;
}

export interface ShareGptConversation {
  readonly id: string;
  readonly title?: string;
  readonly conversations: readonly ShareGptTurn[];
}

function flattenContent(content: RawMessage["content"]): string {
  if (typeof content === "string") return content;
  return content
    .map((block) => {
      if (block.type === "text" && typeof block.text === "string") return block.text;
      if (block.type === "tool_use") return `[tool_use:${block.name ?? "unknown"}] ${JSON.stringify(block.input ?? {})}`;
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

function mapRole(role: string): ShareGptTurn["from"] {
  if (role === "user") return "human";
  if (role === "system") return "system";
  if (role === "tool") return "tool";
  return "gpt";
}

/** Converts a Viper conversation into ShareGPT format for evaluation or local fine-tuning. */
export function toShareGpt(id: string, messages: readonly RawMessage[], title?: string): ShareGptConversation {
  const turns: ShareGptTurn[] = [];
  for (const msg of messages) {
    const value = flattenContent(msg.content).trim();
    if (!value) continue;
    turns.push({ from: mapRole(msg.role), value });
  }
  return { id, ...(title ? { title } : {}), conversations: turns };
}

/** Serializes multiple conversations into ShareGPT JSONL (one JSON object per line). */
export function toShareGptJsonl(items: readonly ShareGptConversation[]): string {
  return items.map((item) => JSON.stringify(item)).join("\n") + (items.length > 0 ? "\n" : "");
}
