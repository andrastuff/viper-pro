import type { ContentBlock, Message } from "viper-engine";

const ORIGIN = { kind: "viper_input_origin_v1", channel: "telegram" } as const;

export function telegramInput(content: readonly ContentBlock[]): readonly ContentBlock[] {
  return [...content, { type: "json", data: ORIGIN }];
}

function isTelegramOrigin(block?: ContentBlock): boolean {
  const data = block?.type === "json" ? block.data : null;
  return !!data && typeof data === "object" && "kind" in data && "channel" in data
    && data.kind === ORIGIN.kind && data.channel === ORIGIN.channel;
}

/** Keep provenance in the durable input, then project a two-word label for the model. */
export function projectTelegramOrigin(messages: readonly Message[]): readonly Message[] {
  return messages.map(message => {
    if (message.role !== "user" || !isTelegramOrigin(message.content.at(-1))) return message;
    return { ...message, content: [{ type: "text", text: "Via Telegram" }, ...message.content.slice(0, -1)] };
  });
}
