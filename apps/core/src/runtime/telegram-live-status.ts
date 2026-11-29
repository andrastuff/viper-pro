import type { prepareAccounts } from "../auth/bootstrap.js";
import type { AuthStore } from "../auth/store.js";
import { status as fetchTelegramStatus } from "../channels/telegram/routes.js";
import type { TrustedScope } from "viper-engine";

function formatTelegramLiveStatus(res: NonNullable<Awaited<ReturnType<typeof fetchTelegramStatus>>>) {
  if (!res.connected) return "Belum ada bot Telegram yang terhubung untuk akun ini.";
  const state = res.paused ? "DIJEDA" : (res.state === "running" ? "AKTIF" : res.state.toUpperCase());
  const chat = res.chat?.username ? `, paired dengan @${res.chat.username}` : "";
  const users = res.allowedUsers.length ? res.allowedUsers.join(", ") : "semua (belum dibatasi)";
  return `Bot Telegram @${res.bot.username} sedang ${state}${chat}. Allowed user IDs: ${users}.`;
}

/** One-line live status of the account's Telegram bot, for the agent's status tool. */
export async function telegramLiveStatus(accounts: AuthStore, telegram: Awaited<ReturnType<typeof prepareAccounts>>["telegram"], scope?: TrustedScope) {
  if (!telegram) return undefined;
  const owner = await accounts.owner();
  const actor = scope?.actorId ? await accounts.byActorId(scope.actorId) : undefined;
  const accountId = actor?.id ?? owner?.id;
  if (!accountId) return undefined;
  const res = await fetchTelegramStatus(telegram, accountId).catch(() => null);
  return res ? formatTelegramLiveStatus(res) : undefined;
}
