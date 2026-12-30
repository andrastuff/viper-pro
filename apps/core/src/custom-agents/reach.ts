import type { TrustedScope } from "viper-engine";
import type { TelegramConnections } from "../channels/telegram/connections.js";
import type { ChatState } from "../channels/telegram/state.js";
import type { ProQuery } from "../runtime/database.js";
import type { AgentLookup } from "./definition.js";

/** Which of its agent's chats (and their schedules) a run may see. Without `only` that is every chat of the agent. */
export interface AgentReach { readonly conversationId: string; readonly only?: readonly string[] }
export type ReachOf = (scope: TrustedScope, runId: string | undefined) => Promise<AgentReach>;

/** Chats the administrator starts in Settings carry this title; Telegram chats are always titled "Telegram". */
export const WEB_CHAT_TITLE = "Uji · ";

/** Used when a server has no way to tell the chats of an agent apart: then nothing is shown. */
export const closedReach: ReachOf = async () => { throw new Error("Past chats and schedules are unavailable to this agent."); };

/**
 * An agent has one account but several audiences. Only the administrator (Settings) and the bot's controller (the paired
 * private chat) see every chat. A group sees its own chats, and a run that fits nowhere sees only its own conversation.
 */
export function agentReach(db: ProQuery, agents: AgentLookup, connections: Pick<TelegramConnections, "get" | "stateStore">): ReachOf {
  return async (scope, runId) => {
    const agent = agents.get(scope.actorId), current = runId ? await rootConversation(db, scope, runId) : undefined;
    if (!agent || !current) return closedReach(scope, runId);
    const { conversationId } = current, connection = await connections.get(agent.accountId);
    const home = telegramChat((await connections.stateStore(agent.accountId).load()).chats, conversationId);
    const everything = home ? home.chatId === connection?.chat?.id : current.title.startsWith(WEB_CHAT_TITLE);
    return everything ? { conversationId } : { conversationId, only: home?.own ?? [conversationId] };
  };
}

/** The Telegram chat a conversation belongs to, with every conversation that chat ever had. */
function telegramChat(chats: Record<string, ChatState>, conversationId: string) {
  for (const [chatId, chat] of Object.entries(chats)) {
    const own = [...chat.pastConversationIds ?? [], ...chat.conversationId ? [chat.conversationId] : []];
    if (own.includes(conversationId)) return { chatId: Number(chatId), own };
  }
  return undefined;
}

/** A sub-agent works in a conversation of its own; what it may see follows from the chat that started it. */
async function rootConversation(db: ProQuery, scope: TrustedScope, runId: string) {
  const { rows } = await db.query(`SELECT c.id, c.title FROM viper_engine.runs r
    JOIN viper_engine.runs root ON root.id=COALESCE(r.root_run_id, r.id) AND root.actor_id=r.actor_id AND root.app_id=r.app_id AND root.tenant_key=r.tenant_key
    JOIN viper_engine.conversations c ON c.id=root.conversation_id
    WHERE r.id=$1 AND r.actor_id=$2 AND r.app_id=$3 AND r.tenant_key=$4`, [runId, scope.actorId, scope.appId, scope.tenantId ?? ""]);
  const row = rows[0] as { id: string; title: string | null } | undefined;
  return row && { conversationId: row.id, title: row.title ?? "" };
}
