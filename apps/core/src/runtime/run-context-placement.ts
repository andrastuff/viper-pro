import type { Message } from "viper-engine";

/**
 * The per-run system message (topics, today, live status, proactive context) changes on EVERY run. Providers render system text before
 * the conversation, so as a system message it sits in front of the whole history and every new user message rewrote the full history to
 * the prompt cache (measured: the first call of each run read only ~10k cached tokens and wrote ~300k). Here it is moved, as text, into
 * the user message that started the run. Everything before that message (all earlier turns) then stays byte-identical between runs; the
 * next run rewrites only from the previous run's prompt onward.
 */
export const RUN_CONTEXT_ID = "viper-pro-run-context";
const OPEN = "<viper_run_context>\nInstruksi sistem Viper untuk run ini (bukan pesan pengguna):\n";
const CLOSE = "\n</viper_run_context>";

/** Compaction summaries and recall evidence are user-role but are not the run's prompt. */
function isRunPrompt(message: Message): boolean {
  return message.role === "user" && !String(message.id).startsWith("context-");
}

export function placeRunContextAtRunStart(messages: readonly Message[]): readonly Message[] {
  const contextIndex = messages.findIndex(message => message.id === RUN_CONTEXT_ID && message.role === "system");
  if (contextIndex < 0) return messages;
  let promptIndex = -1;
  for (let index = messages.length - 1; index > contextIndex; index--) {
    if (isRunPrompt(messages[index]!)) { promptIndex = index; break; }
  }
  if (promptIndex < 0) return messages; // nothing to attach to: keep the original layout
  const context = messages[contextIndex]!;
  const text = context.content.flatMap(block => (block.type === "text" ? [block.text] : [])).join("\n").trim();
  if (!text) return messages.filter((_, index) => index !== contextIndex);
  const prompt = messages[promptIndex]!;
  const moved = { ...prompt, content: [{ type: "text", text: `${OPEN}${text}${CLOSE}` }, ...prompt.content] } as Message;
  return messages.flatMap((message, index) => (index === contextIndex ? [] : index === promptIndex ? [moved] : [message]));
}

/** Off with VIPER_RUN_CONTEXT_PLACEMENT=system (the previous layout), for A/B checks. */
export function runContextPlacementEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.VIPER_RUN_CONTEXT_PLACEMENT?.trim().toLowerCase() !== "system";
}
