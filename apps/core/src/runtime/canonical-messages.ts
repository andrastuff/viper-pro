import type { Message } from "viper-engine";

/** Keep structured message values stable after persistence reorders JSON object keys. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    const items = value.map(canonical);
    return items.every((item, index) => item === value[index]) ? value : items;
  }
  if (value === null || typeof value !== "object") return value;
  const original = Object.entries(value);
  const entries = original.map(([key, item]) => [key, canonical(item)] as const)
    .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
  return entries.every(([key, item], index) => key === original[index]?.[0] && item === original[index]?.[1])
    ? value : Object.fromEntries(entries);
}

export function canonicalMessages(messages: readonly Message[]): readonly Message[] {
  return messages.map(message => {
    const content = message.content.map(block => block.type === "json" ? { ...block, data: canonical(block.data) as typeof block.data } : block);
    const changedContent = content.some((block, index) => block !== message.content[index]);
    if (message.role === "assistant" && message.toolCalls) {
      const toolCalls = message.toolCalls.map(call => ({ ...call, arguments: canonical(call.arguments) as typeof call.arguments }));
      return { ...message, ...(changedContent ? { content } : {}), toolCalls };
    }
    return changedContent ? { ...message, content } as Message : message;
  });
}
