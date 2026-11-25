/** Minimal Telegram Bot API client (long polling). Never logs or returns the bot token. */
export interface TelegramMessage {
  readonly message_id: number;
  readonly chat: { readonly id: number; readonly type?: string };
  readonly from?: { readonly id: number; readonly username?: string };
  readonly text?: string;
}
export interface TelegramCallback {
  readonly id: string;
  readonly from: { readonly id: number };
  readonly message?: { readonly message_id: number; readonly chat: { readonly id: number }; readonly text?: string };
  readonly data?: string;
}
export interface TelegramUpdate { readonly update_id: number; readonly message?: TelegramMessage; readonly callback_query?: TelegramCallback }
export interface InlineButton { readonly text: string; readonly callback_data: string }
export interface TelegramBot { readonly id: number; readonly username: string; readonly first_name?: string }

export interface BotCommand { readonly command: string; readonly description: string }
export interface TelegramPort {
  updates(offset: number, timeoutSec?: number): Promise<readonly TelegramUpdate[]>;
  /** Registers the `/` autocomplete menu. Optional so test doubles stay small. */
  setCommands?(commands: readonly BotCommand[]): Promise<unknown>;
  send(chatId: number, text: string, buttons?: readonly (readonly InlineButton[])[]): Promise<{ message_id: number }>;
  edit(chatId: number, messageId: number, text: string): Promise<unknown>;
  answer(callbackId: string, text: string): Promise<unknown>;
}
/** Calls used only when a user connects a bot in Settings. */
export interface TelegramAdminPort {
  me(): Promise<TelegramBot>;
  deleteWebhook(): Promise<unknown>;
}

/** Telegram refused a call. `status` is Telegram's error_code (401 token revoked, 409 another poller, 429 rate limit). */
export class TelegramApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); this.name = "TelegramApiError"; }
}

export const BOT_TOKEN = /^\d{3,20}:[A-Za-z0-9_-]{20,}$/;

export class TelegramApi implements TelegramPort, TelegramAdminPort {
  constructor(private readonly token: string, private readonly fetcher: typeof fetch = fetch, private readonly base = "https://api.telegram.org") {
    if (!BOT_TOKEN.test(token)) throw new Error("Invalid Telegram bot token");
  }

  private async call<T>(method: string, body: Record<string, unknown>, timeoutMs = 15000): Promise<T> {
    const response = await this.fetcher(`${this.base}/bot${this.token}/${method}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
    });
    const json = await response.json().catch(() => ({ ok: false })) as { ok: boolean; result?: T; description?: string; error_code?: number };
    if (!json.ok) {
      throw new TelegramApiError(`Telegram ${method} failed: ${String(json.description ?? response.status).slice(0, 200)}`, Number(json.error_code ?? response.status));
    }
    return json.result as T;
  }

  updates(offset: number, timeoutSec = 25) {
    return this.call<TelegramUpdate[]>("getUpdates", { offset, timeout: timeoutSec, allowed_updates: ["message", "callback_query"] }, (timeoutSec + 10) * 1000);
  }
  send(chatId: number, text: string, buttons?: readonly (readonly InlineButton[])[]) {
    return this.call<{ message_id: number }>("sendMessage", { chat_id: chatId, text, ...(buttons ? { reply_markup: { inline_keyboard: buttons } } : {}) });
  }
  edit(chatId: number, messageId: number, text: string) {
    return this.call<unknown>("editMessageText", { chat_id: chatId, message_id: messageId, text });
  }
  answer(callbackId: string, text: string) {
    return this.call<unknown>("answerCallbackQuery", { callback_query_id: callbackId, text: text.slice(0, 190) });
  }
  setCommands(commands: readonly BotCommand[]) {
    return this.call<unknown>("setMyCommands", { commands: commands.map(({ command, description }) => ({ command, description: description.slice(0, 256) })) });
  }
  me() { return this.call<TelegramBot>("getMe", {}); }
  deleteWebhook() { return this.call<unknown>("deleteWebhook", { drop_pending_updates: false }); }
}
