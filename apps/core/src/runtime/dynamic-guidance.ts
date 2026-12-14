import type { Message, ToolCall, ToolResultMessage } from "viper-engine";
import { PROMPT_TOPICS, SUB_AGENT_GUIDANCE } from "./instruction-topics.js";
import { PUBLISH_REMINDER, needsPublishReminder } from "./instructions-v2.js";
import { RUN_CONTEXT_ID, type RunContextMemory } from "./run-context-placement.js";
import { isReadOnlyShellCommand } from "./readonly-shell.js";

const OPEN = "[Viper]";
const PUBLISHED = "Publishing confirmed for downloads[]; publish any other file that has not succeeded yet.";
const NOT_PUBLISHED = "Publishing not confirmed; errors[]: never claim a failed file as an attachment.";
const LATE_PYTHON = "PYTHON: use the project environment revision; save results, close kernels; obey installPolicy, never install globally.";
const DEFERRED_BATCH = "This tool was deferred because another tool in the same step is waiting for approval. Run memory searches/sub-agents separately, before or after the tool that needs approval.";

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

/** Parse only trusted topic lines present in Viper-generated context or earlier visible turns. */
function includeKnownTopics(seen: Set<string>, context: string | undefined): void {
  if (!context) return;
  const header = context.split(/\n(?:Today|Hari ini):/)[0] ?? context;
  for (const topic of PROMPT_TOPICS) {
    const content = topic.id === "subagents" ? SUB_AGENT_GUIDANCE : topic.text;
    if (!content) continue;
    const marker = topic.id === "subagents" ? `${content} ` : content;
    if (header.startsWith(marker) || header.includes(`\n${marker}`)) seen.add(topic.id);
  }
}

function systemContext(messages: readonly Message[]) {
  const context = messages.find(message => message.id === RUN_CONTEXT_ID && message.role === "system");
  return context?.content.flatMap(block => block.type === "text" ? [block.text] : []).join("\n");
}

function isUserPrompt(message: Message): boolean {
  return message.role === "user" && !String(message.id).startsWith("context-");
}

function rememberTrustedUpdate(seen: Set<string>, trusted: Set<string>, update: string | undefined): void {
  if (!update) return;
  includeKnownTopics(trusted, update);
  trusted.forEach(topic => seen.add(topic));
}

/** Deterministic notes travel with the tool result that triggered them; older cache prefixes stay unchanged. */
export function addDynamicToolGuidance(messages: readonly Message[], memory?: RunContextMemory): readonly Message[] {
  const calls = new Map<string, ToolCall>();
  let seen = new Set<string>();
  const priorTrusted = new Set<string>();
  const lastUser = messages.findLast(isUserPrompt);
  const currentSystem = systemContext(messages);
  return messages.map(message => {
    if (isUserPrompt(message)) {
      const context = memory?.get(String(message.id)) ?? (message === lastUser ? currentSystem : undefined);
      includeKnownTopics(priorTrusted, context);
      seen = new Set(priorTrusted);
    }
    if (message.role === "assistant") {
      for (const call of message.toolCalls ?? []) calls.set(call.id, call);
      return message;
    }
    if (message.role === "tool") {
      rememberTrustedUpdate(seen, priorTrusted, memory?.updateFor(String(message.id)));
      return withGuidance(message, calls.get(message.toolCallId), seen);
    }
    return message;
  });
}

function isDeferredForApproval(result: ToolResultMessage): boolean {
  if (result.outcome !== "error") return false;
  return result.content.some(block => block.type === "json" && block.data && typeof block.data === "object" && !Array.isArray(block.data)
    && typeof (block.data as Record<string, unknown>)['error'] === "string"
    && String((block.data as Record<string, unknown>)['error']).includes("awaits approval"));
}

function withGuidance(message: ToolResultMessage, call: ToolCall | undefined, seen: Set<string>): ToolResultMessage {
  const name = call && localName(call.name);
  if (!name || !call) return message;
  const notes = guidanceFor(name, seen);
  if (isDeferredForApproval(message)) notes.push(DEFERRED_BATCH);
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
  // A lookup (grep, cat, tail, systemctl status, …) never produces a file for the user.
  if (name === "os_shell_exec" && isReadOnlyShellCommand(call.arguments["command"])) return false;
  if (!needsPublishReminder([name]) && !outputWrite(name, call)) return false;
  seen.add(REMINDED);
  return true;
}

function outputWrite(name: string, call: ToolCall): boolean {
  if (name !== "os_file_write" && name !== "os_file_edit") return false;
  const path = call.arguments['path'];
  return typeof path === "string" && /(?:^|\/)output\//.test(path.replace(/\\/g, "/"));
}
