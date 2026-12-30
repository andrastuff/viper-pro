import type { Account, AuthStore } from "../auth/store.js";
import type { TelegramPort } from "../channels/telegram/api.js";
import type { TelegramConnections } from "../channels/telegram/connections.js";
import type { AgentRegistry } from "../custom-agents/registry.js";
import { ANALYST_DRAFT } from "../custom-agents/templates.js";
import { isAnalystActor, newAnalystActorId } from "./profile.js";

interface AccountDeps {
  readonly store: Pick<AuthStore, "byId" | "createServiceAccount" | "disableServiceAccount">;
  readonly connections: Pick<TelegramConnections, "accounts" | "get" | "connect" | "pairChat" | "disconnect">;
}
export interface NewAnalyst { readonly name: string; readonly botToken: string; readonly telegramUserId: number }

/**
 * Creates an analyst account with its own bot. `telegramUserId` is the person who controls it: only they can activate a
 * group or use the bot in a private chat (a private chat id equals the user id). The bot starts with the next restart.
 */
export async function createAnalyst(deps: AccountDeps, api: TelegramPort, input: NewAnalyst) {
  if (!Number.isSafeInteger(input.telegramUserId) || input.telegramUserId <= 0) throw new Error("Telegram user id must be a positive number.");
  const bot = await api.me?.();
  if (!bot?.username) throw new Error("Telegram did not return this bot's username.");
  const actorId = newAnalystActorId();
  const account = await deps.store.createServiceAccount({ username: actorId.slice(0, 32).replace(/-+$/, ""), displayName: input.name, actorId });
  try {
    await deps.connections.connect(account.id, input.botToken, { id: bot.id, username: bot.username }, [input.telegramUserId]);
    await deps.connections.pairChat(account.id, input.telegramUserId);
  } catch (error) { await deps.store.disableServiceAccount(account.id); throw error; }
  return { accountId: account.id, bot: bot.username, readsAllGroupMessages: bot.can_read_all_group_messages === true };
}

export async function listAnalysts(deps: AccountDeps): Promise<{ accountId: string; name: string; bot: string }[]> {
  const found = [];
  for (const id of await deps.connections.accounts()) {
    const account = await deps.store.byId(id), connection = await deps.connections.get(id);
    if (analyst(account) && connection) found.push({ accountId: id, name: account.displayName, bot: connection.bot.username });
  }
  return found;
}

/** Removes the bot, revokes its internal token and disables the account. Refuses ordinary accounts. */
export async function disableAnalyst(deps: AccountDeps, accountId: string): Promise<void> {
  if (!analyst(await deps.store.byId(accountId))) throw new Error("No active analyst account with this id.");
  await deps.connections.disconnect(accountId);
  await deps.store.disableServiceAccount(accountId);
}

/**
 * Turns an analyst account into an agent with the same prompt and tools. Nothing is copied or moved: the account keeps
 * its bot, chats, files and model, so it can be changed like any agent. `releaseAnalyst` undoes it. Restart core after.
 */
export async function adoptAnalyst(deps: Pick<AccountDeps, "store">, registry: AgentRegistry, accountId: string): Promise<string> {
  const account = await deps.store.byId(accountId);
  if (!analyst(account)) throw new Error("No active analyst account with this id.");
  if (registry.get(account.actorId)) throw new Error("This analyst account is already an agent.");
  await registry.save({ ...ANALYST_DRAFT, name: account.displayName, actorId: account.actorId, accountId, createdAt: new Date().toISOString() });
  return account.displayName;
}

export async function releaseAnalyst(deps: Pick<AccountDeps, "store">, registry: AgentRegistry, accountId: string): Promise<void> {
  const account = await deps.store.byId(accountId);
  if (!analyst(account) || !registry.get(account.actorId)) throw new Error("No adopted analyst account with this id.");
  await registry.remove(account.actorId);
}

function analyst(account: Account | null): account is Account { return account !== null && isAnalystActor(account.actorId); }
