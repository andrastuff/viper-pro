import type { TelegramMessage } from "./api.js";
import { HELP } from "./format.js";
import type { GatewayDeps } from "./gateway.js";

type Pairing = Pick<GatewayDeps, "allowedUsers" | "pair" | "pairUser" | "api">;

export async function pairChat(deps: Pairing, message: TelegramMessage, text: string, log: (event: Record<string, unknown>) => void) {
  const chatId = message.chat.id, fromId = message.from?.id, username = message.from?.username;
  if (fromId && deps.allowedUsers?.has(fromId) && await deps.pairUser?.(chatId, fromId, username)) {
    log({ event: "telegram_user_paired", chatId, fromId });
    await deps.api.send(chatId, `✅ Terhubung dengan Viper!\nHalo! User ID ${fromId} terverifikasi.\n\n${HELP}`);
    return true;
  }
  const code = /^\/start(?:@\w+)?\s+([A-Za-z0-9_-]{6,64})$/.exec(text)?.[1];
  if (!code || !await deps.pair?.(chatId, code, username)) return false;
  log({ event: "telegram_paired", chatId });
  await deps.api.send(chatId, `✅ Terhubung dengan Viper.\n\n${HELP}`);
  return true;
}
