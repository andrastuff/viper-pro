/** Minimal Telegram Bot API client (long polling). Never logs or returns the bot token. */
export interface TelegramEntity {
  readonly type: string;
  readonly offset: number;
  readonly length: number;
  readonly user?: { readonly id: number };
}
export interface TelegramPhotoSize { readonly file_id: string; readonly width?: number; readonly height?: number; readonly file_size?: number }
export interface TelegramFileRef { readonly file_id: string; readonly file_name?: string; readonly mime_type?: string; readonly file_size?: number }
export interface TelegramMessage {
  readonly message_id: number;
  readonly photo?: readonly TelegramPhotoSize[];
  readonly document?: TelegramFileRef;
  readonly chat: { readonly id: number; readonly type?: string; readonly title?: string };
  readonly from?: { readonly id: number; readonly username?: string; readonly is_bot?: boolean };
  readonly text?: string;
  readonly entities?: readonly TelegramEntity[];
  readonly caption?: string;
  /** The message being replied to. Telegram embeds its full content, also when it was sent by another bot. */
  readonly reply_to_message?: {
    readonly message_id?: number;
    readonly from?: { readonly id: number; readonly is_bot?: boolean; readonly username?: string; readonly first_name?: string };
    readonly sender_chat?: { readonly title?: string; readonly username?: string };
    readonly text?: string;
    readonly caption?: string;
    readonly photo?: readonly TelegramPhotoSize[];
    readonly document?: TelegramFileRef;
  };
  /** The part of the replied-to message the user selected, if any. */
  readonly quote?: { readonly text?: string };
}
export interface TelegramCallback {
  readonly id: string;
  readonly from: { readonly id: number };
  readonly message?: { readonly message_id: number; readonly chat: { readonly id: number; readonly type?: string }; readonly text?: string };
  readonly data?: string;
}
export interface TelegramUpdate { readonly update_id: number; readonly message?: TelegramMessage; readonly callback_query?: TelegramCallback }
export type InlineButton = { readonly text: string } & ({ readonly callback_data: string } | { readonly url: string });
export interface TelegramBot {
  readonly id: number;
  readonly username: string;
  readonly first_name?: string;
  /** False while BotFather privacy mode is on: the bot then only sees mentions, commands and replies in groups. */
  readonly can_read_all_group_messages?: boolean;
}
export interface TelegramDocument { readonly name: string; readonly file: Blob }
/** A file received from a user, downloaded through getFile. */
export interface TelegramDownload { readonly bytes: Uint8Array; readonly filePath: string }

export interface BotCommand { readonly command: string; readonly description: string }
export interface SendOptions {
  readonly silent?: boolean;
  /** Formatting as Telegram entities (offsets in UTF-16 units). Used instead of parse_mode, so no escaping is needed. */
  readonly entities?: readonly { readonly type: string; readonly offset: number; readonly length: number; readonly url?: string; readonly language?: string }[];
}
export interface TelegramPort {
  updates(offset: number, timeoutSec?: number, signal?: AbortSignal): Promise<readonly TelegramUpdate[]>;
  /** Registers the `/` autocomplete menu. Optional so test doubles stay small. */
  setCommands?(commands: readonly BotCommand[]): Promise<unknown>;
  send(chatId: number, text: string, buttons?: readonly (readonly InlineButton[])[], options?: SendOptions): Promise<{ message_id: number }>;
  edit(chatId: number, messageId: number, text: string, buttons?: readonly (readonly InlineButton[])[]): Promise<unknown>;
  draft?(chatId: number, draftId: number, text: string, signal?: AbortSignal): Promise<unknown>;
  sendDocument?(chatId: number, document: TelegramDocument, signal?: AbortSignal): Promise<unknown>;
  /** Downloads a user's file; rejects when it is larger than maxBytes. Optional so test doubles stay small. */
  downloadFile?(fileId: string, maxBytes: number, signal?: AbortSignal): Promise<TelegramDownload>;
  typing?(chatId: number, signal?: AbortSignal): Promise<unknown>;
  remove?(chatId: number, messageId: number): Promise<unknown>;
  answer(callbackId: string, text: string): Promise<unknown>;
  /** Own identity (username for mention detection in groups). Optional so test doubles stay small. */
  me?(): Promise<TelegramBot>;
}
/** Calls used only when a user connects a bot in Settings. */
export interface TelegramAdminPort {
  me(): Promise<TelegramBot>;
  deleteWebhook(): Promise<unknown>;
}

/** Telegram refused a call. `status` is Telegram's error_code (401 token revoked, 409 another poller, 429 rate limit). */
export class TelegramApiError extends Error {
  constructor(message: string, readonly status: number, readonly retryAfter?: number) { super(message); this.name = "TelegramApiError"; }
}

export const BOT_TOKEN = /^\d{3,20}:[A-Za-z0-9_-]{20,}$/;

export class TelegramApi implements TelegramPort, TelegramAdminPort {
  constructor(private readonly token: string, private readonly fetcher: typeof fetch = fetch, private readonly base = "https://api.telegram.org") {
    if (!BOT_TOKEN.test(token)) throw new Error("Invalid Telegram bot token");
  }

  private call<T>(method: string, body: Record<string, unknown>, timeoutMs = 15000, signal?: AbortSignal) {
    return this.post<T>(method, JSON.stringify(body), timeoutMs, signal);
  }

  private async post<T>(method: string, body: string | FormData, timeoutMs: number, signal?: AbortSignal): Promise<T> {
    const timeout = AbortSignal.timeout(timeoutMs);
    const response = await this.fetcher(`${this.base}/bot${this.token}/${method}`, {
      method: "POST", body, ...(typeof body === "string" ? { headers: { "content-type": "application/json" } } : {}), redirect: "error",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    const json = await response.json().catch(() => ({ ok: false })) as {
      ok: boolean; result?: T; description?: string; error_code?: number; parameters?: { retry_after?: number };
    };
    if (!json.ok) {
      throw new TelegramApiError(`Telegram ${method} failed: ${String(json.description ?? response.status).slice(0, 200)}`,
        Number(json.error_code ?? response.status), json.parameters?.retry_after);
    }
    return json.result as T;
  }

  updates(offset: number, timeoutSec = 25, signal?: AbortSignal) {
    return this.call<TelegramUpdate[]>("getUpdates", { offset, timeout: timeoutSec, allowed_updates: ["message", "callback_query"] }, (timeoutSec + 10) * 1000, signal);
  }
  send(chatId: number, text: string, buttons?: readonly (readonly InlineButton[])[], options?: SendOptions) {
    return this.call<{ message_id: number }>("sendMessage", { chat_id: chatId, text,
      ...(buttons ? { reply_markup: { inline_keyboard: buttons } } : {}), ...(options?.silent ? { disable_notification: true } : {}),
      ...(options?.entities?.length ? { entities: options.entities } : {}) });
  }
  edit(chatId: number, messageId: number, text: string, buttons: readonly (readonly InlineButton[])[] = []) {
    return this.call<unknown>("editMessageText", { chat_id: chatId, message_id: messageId, text, reply_markup: { inline_keyboard: buttons } });
  }
  draft(chatId: number, draftId: number, text: string, signal?: AbortSignal) {
    return this.call<unknown>("sendMessageDraft", { chat_id: chatId, draft_id: draftId, text }, 3_000, signal);
  }
  sendDocument(chatId: number, document: TelegramDocument, signal?: AbortSignal) {
    const body = new FormData();
    body.set("chat_id", String(chatId));
    body.set("document", document.file, document.name);
    return this.post<unknown>("sendDocument", body, 90_000, signal);
  }
  async downloadFile(fileId: string, maxBytes: number, signal?: AbortSignal): Promise<TelegramDownload> {
    const info = await this.call<{ file_path?: string; file_size?: number }>("getFile", { file_id: fileId }, 10_000, signal);
    if (!info.file_path) throw new Error("Telegram getFile returned no path");
    if ((info.file_size ?? 0) > maxBytes) throw new Error("File too large");
    const timeout = AbortSignal.timeout(60_000);
    const response = await this.fetcher(`${this.base}/file/bot${this.token}/${info.file_path}`, { redirect: "error", signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!response.ok) throw new Error(`Telegram file download failed: ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > maxBytes) throw new Error("File too large");
    return { bytes, filePath: info.file_path };
  }
  typing(chatId: number, signal?: AbortSignal) { return this.call<unknown>("sendChatAction", { chat_id: chatId, action: "typing" }, 3_000, signal); }
  remove(chatId: number, messageId: number) { return this.call<unknown>("deleteMessage", { chat_id: chatId, message_id: messageId }, 5_000); }
  answer(callbackId: string, text: string) {
    return this.call<unknown>("answerCallbackQuery", { callback_query_id: callbackId, text: text.slice(0, 190) });
  }
  setCommands(commands: readonly BotCommand[]) {
    return this.call<unknown>("setMyCommands", { commands: commands.map(({ command, description }) => ({ command, description: description.slice(0, 256) })) });
  }
  me() { return this.call<TelegramBot>("getMe", {}); }
  deleteWebhook() { return this.call<unknown>("deleteWebhook", { drop_pending_updates: false }); }
}
