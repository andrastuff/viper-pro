import type { Message } from "viper-engine";
import { PROMPT_TOPICS } from "./instruction-topics.js";
import { RUN_CONTEXT_ID } from "./run-context-placement.js";

const python = PROMPT_TOPICS.find(topic => topic.id === "python");
const arithmetic = "Check all operands, signs and units before reporting the result. Respect the requested answer format. If Python is needed, use python_environment_info, python_environment_prepare and python_execute with the project revision. Obey installPolicy. Never install globally, with --user or into Viper's .venv, or bypass policy via shell.";

function calculationOnly(messages: readonly Message[]): boolean {
  if (!python) return false;
  const recent = messages.filter(m => m.role === "user").slice(-3);
  const prompts = recent.map(m => m.content.flatMap(b => b.type === "text" ? [b.text] : []).join("\n"));
  if (!/\bhitung(?:kan)?\b/i.test(prompts.at(-1) ?? "")) return false;
  if (python.words.test(prompts.join("\n").replace(/\bhitung(?:kan)?\b/gi, ""))) return false;
  return !messages.some(m => m.role === "assistant" && m.toolCalls?.some(c => /^(?:os__)?python_/.test(c.name)));
}

/** Use the run's pinned model. Only shorten Viper's own opening topic, before run context is remembered. */
export function calculationContext(model: string, messages: readonly Message[]): readonly Message[] {
  if (model !== "deepseek-v4.1-flash" || !python) return messages;
  const context = messages.find(m => m.role === "system" && m.id === RUN_CONTEXT_ID);
  const block = context?.content[0];
  if (!context || block?.type !== "text" || !block.text.startsWith(python.text + "\n")) return messages;
  if (!calculationOnly(messages)) return messages;
  const replacement = { ...block, text: arithmetic + block.text.slice(python.text.length) };
  return messages.map(m => m === context ? { ...m, content: [replacement, ...m.content.slice(1)] } : m);
}
