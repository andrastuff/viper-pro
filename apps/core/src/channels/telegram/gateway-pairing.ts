import { HELP } from "./format.js";
import type { GatewayDeps } from "./gateway-types.js";

export interface PairingIo {
  readonly deps: GatewayDeps;
  say(chatId: number, text: string): Promise<void>;
  log(event: Record<string, unknown>): void;
  syncCommands(): Promise<void>;
}

/** Unknown chat: pair with allowedUsers (strict ID allowlist) or valid `/start <code>`. */
export async function unpaired(io: PairingIo, chatId: number, text: string, username?: string, fromId?: number) {
  if (fromId && io.deps.allowedUsers?.has(fromId)) {
    if (io.deps.pairUser) await io.deps.pairUser(chatId, fromId, username);
    io.log({ event: "telegram_user_paired", chatId, fromId });
    void io.syncCommands();
    return io.say(chatId, `✅ Terhubung dengan Viper!\nHalo! User ID ${fromId} terverifikasi.\n\n${HELP}`);
  }
  const code = /^\/start(?:@\w+)?\s+([A-Za-z0-9_-]{6,64})$/.exec(text)?.[1];
  if (code && io.deps.pair && await io.deps.pair(chatId, code, username)) {
    io.log({ event: "telegram_paired", chatId });
    void io.syncCommands();
    return io.say(chatId, `✅ Terhubung dengan Viper.\n\n${HELP}`);
  }
  return refuse(io, chatId, fromId);
}

export async function refuse(io: PairingIo, chatId: number, fromId?: number) {
  const id = fromId ?? chatId;
  io.log({ event: "telegram_refused", chatId, fromId: id });
  if (io.deps.allowedUsers && io.deps.allowedUsers.size > 0) {
    await io.say(chatId, `⛔ Akses ditolak. User ID Telegram Anda: ${id}.\nAkun Anda belum terdaftar di daftar pengguna yang diizinkan (allowed users).\nMinta pemilik bot untuk mengizinkan User ID ini di chat Viper.`);
    return;
  }
  await io.say(chatId, io.deps.pair
    ? "Chat ini belum terhubung. Buka Viper → Pengaturan → Plugins → Telegram, lalu tekan \"Buka di Telegram\"."
    : `Akses ditolak. Chat ID Anda: ${chatId}. Minta pemilik Viper menambahkannya ke VIPER_TELEGRAM_ALLOWED_USERS.`);
}
