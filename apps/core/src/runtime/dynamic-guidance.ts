import type { Message, ToolCall, ToolResultMessage } from "viper-engine";
import { PROMPT_TOPICS, SUB_AGENT_GUIDANCE } from "./instruction-topics.js";
import { PUBLISH_REMINDER, needsPublishReminder } from "./instructions-v2.js";
import { RUN_CONTEXT_ID, type RunContextMemory } from "./run-context-placement.js";

const OPEN = "[Viper]";
const PUBLISHED = "Publikasi terkonfirmasi untuk downloads[]; publikasikan file lain yang belum berhasil.";
const NOT_PUBLISHED = "Publikasi belum terkonfirmasi; errors[]: jangan klaim file gagal sebagai lampiran.";
const LATE_PYTHON = "PYTHON: pakai revision environment project; simpan hasil, tutup kernel; patuhi installPolicy, jangan instal global.";

/** Only Viper's own tool namespace can trigger trusted runtime advice. */
function localName(name: string): string | undefined {
  if (name.startsWith("os__")) return name.slice(4);
  return name.includes("__") ? undefined : name;
}

function published(result: ToolResultMessage): boolean {
  if (result.outcome !== "success") return false;
  return result.content.some(block => {
    if (block.type !== "json" || !block.data || typeof block.data !== "object" || Array.isArray(block.data)) return false;
    const data = block.data as Readonly<Record<string, unknown>>;
    return data['kind'] === "viper_artifacts_v1" && Array.isArray(data['downloads']) && data['downloads'].length > 0
      && data['downloads'].every(item => item && typeof item === "object" && !Array.isArray(item)
        && typeof (item as Record<string, unknown>)['downloadUrl'] === "string" && Boolean((item as Record<string, unknown>)['downloadUrl']))
      && Array.isArray(data['errors']) && data['errors'].length === 0;
  });
}

function guidanceFor(name: string, seen: Set<string>): string[] {
  const result: string[] = [];
  for (const topic of PROMPT_TOPICS) {
    if (seen.has(topic.id) || !topic.tools.some(prefix => name.startsWith(prefix))) continue;
    seen.add(topic.id);
    // Publishing a file says nothing about video, social media or other media workflows.
    if (topic.id === "media") continue;
    if (topic.id === "python") { result.push(LATE_PYTHON); continue; }
    if (topic.id === "subagents") result.push(SUB_AGENT_GUIDANCE);
    else if (topic.text) result.push(topic.text);
  }
  return result;
}

/** Parse only the ordered topic prefix that Viper generated, stopping before identity and live data. */
function includeKnownTopics(seen: Set<string>, context: string | undefined): void {
  if (!context) return;
  let rest = context;
  for (const topic of PROMPT_TOPICS) {
    const content = topic.id === "subagents" ? SUB_AGENT_GUIDANCE : topic.text;
    if (!content || !rest.startsWith(content)) continue;
    const suffix = rest.slice(content.length);
    if (topic.id === "subagents") {
      if (!suffix.startsWith(" ") || !suffix.includes("\n")) continue;
      rest = suffix.slice(suffix.indexOf("\n") + 1);
    } else {
      if (!suffix.startsWith("\n")) continue;
      rest = suffix.slice(1);
    }
    seen.add(topic.id);
  }
}

function systemContext(messages: readonly Message[]) {
  const context = messages.find(message => message.id === RUN_CONTEXT_ID && message.role === "system");
  return context?.content.flatMap(block => block.type === "text" ? [block.text] : []).join("\n");
}

function isUserPrompt(message: Message): boolean {
  return message.role === "user" && !String(message.id).startsWith("context-");
}

function resetForUser(seen: Set<string>, message: Message, lastUser: Message | undefined,
  memory: RunContextMemory | undefined, currentSystem: string | undefined): void {
  seen.clear();
  includeKnownTopics(seen, memory?.get(String(message.id)) ?? (message === lastUser ? currentSystem : undefined));
}

/** Deterministic notes travel with the tool result that triggered them; older cache prefixes stay unchanged. */
export function addDynamicToolGuidance(messages: readonly Message[], memory?: RunContextMemory): readonly Message[] {
  const calls = new Map<string, ToolCall>();
  const seen = new Set<string>();
  const lastUser = messages.findLast(isUserPrompt);
  const currentSystem = systemContext(messages);
  return messages.map(message => {
    if (isUserPrompt(message)) resetForUser(seen, message, lastUser, memory, currentSystem);
    if (message.role === "assistant") {
      for (const call of message.toolCalls ?? []) calls.set(call.id, call);
      return message;
    }
    if (message.role === "tool") includeKnownTopics(seen, memory?.updateFor(String(message.id)));
    return message.role === "tool" ? withGuidance(message, calls.get(message.toolCallId), seen) : message;
  });
}

function withGuidance(message: ToolResultMessage, call: ToolCall | undefined, seen: Set<string>): ToolResultMessage {
  const name = call && localName(call.name);
  if (!name || !call) return message;
  const notes = guidanceFor(name, seen);
  if (publishReminderDue(name, call, seen)) notes.push(PUBLISH_REMINDER);
  if (name === "artifact_publish") { seen.delete(REMINDED); notes.push(published(message) ? PUBLISHED : NOT_PUBLISHED); }
  return notes.length ? { ...message, content: [...message.content, { type: "text", text: `${OPEN}\n${notes.join("\n")}` }] } : message;
}

const REMINDED = "publish-reminded";
const READ_ONLY_JOBS = /^job_(status|list|cancel)$/;

/**
 * The publish reminder once per user turn: at the first file-producing call, and again only after an artifact_publish
 * (a new file may follow). Polling a job never produces a file, so job_status and friends never carry it.
 */
function publishReminderDue(name: string, call: ToolCall, seen: Set<string>): boolean {
  if (seen.has(REMINDED) || READ_ONLY_JOBS.test(name)) return false;
  if (!needsPublishReminder([name]) && !outputWrite(name, call)) return false;
  seen.add(REMINDED);
  return true;
}

function outputWrite(name: string, call: ToolCall): boolean {
  if (name !== "os_file_write" && name !== "os_file_edit") return false;
  const path = call.arguments['path'];
  return typeof path === "string" && /(?:^|\/)output\//.test(path.replace(/\\/g, "/"));
}
