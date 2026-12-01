/**
 * Conversation branching UI (PLAN-BRANCHING). Self-contained: MessageItem mounts AssistantMessageMeta in the answer's
 * action row and wraps the user bubble in UserMessageShell; Thread mounts BranchBanner. Removing those three mounts
 * removes the feature; the logic lives in lib/chat/branching.ts and the engine fork endpoint.
 */
export { AssistantMessageMeta } from "./AssistantMessageMeta";
export { UserMessageShell } from "./UserMessageMeta";
export { BranchBanner } from "./BranchBanner";
