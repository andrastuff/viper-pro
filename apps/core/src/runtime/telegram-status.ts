import type { TrustedScope } from "viper-engine";
import type { AuthStore } from "../auth/store.js";
import type { prepareAccounts } from "../auth/bootstrap.js";
import { status as fetchTelegramStatus } from "../channels/telegram/routes.js";

function formatTelegramLiveStatus(res: NonNullable<Awaited<ReturnType<typeof fetchTelegramStatus>>>) {
  if (!res.connected) return "No Telegram bot is connected for this account.";
  const state = res.paused ? "PAUSED" : (res.state === "running" ? "ACTIVE" : res.state.toUpperCase());
  const chat = res.chat?.username ? `, paired with @${res.chat.username}` : "";
  const users = res.allowedUsers.length ? res.allowedUsers.join(", ") : "all (unrestricted)";
  return `Telegram bot @${res.bot.username} is ${state}${chat}. Allowed user IDs: ${users}.`;
}

export async function telegramLiveStatus(accounts: AuthStore, telegram: Awaited<ReturnType<typeof prepareAccounts>>["telegram"], scope?: TrustedScope) {
  if (!telegram) return undefined;
  const owner = await accounts.owner();
  const actor = scope?.actorId ? await accounts.byActorId(scope.actorId) : undefined;
  const accountId = actor?.id ?? owner?.id;
  if (!accountId) return undefined;
  const res = await fetchTelegramStatus(telegram, accountId).catch(() => null);
  return res ? formatTelegramLiveStatus(res) : undefined;
}
