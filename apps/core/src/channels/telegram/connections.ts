import { randomBytes } from "node:crypto";
import type { SecretBox } from "../../auth/crypto.js";
import { tokenDigest } from "../../auth/crypto.js";
import type { AuthStore } from "../../auth/store.js";
import { parseGatewayState, type GatewayState, type StateStore } from "./state.js";

/**
 * Per-account Telegram connections (PLAN-CHANNELS): each user brings their own bot. Stored in viper_pro.settings like
 * the Google connection, so the Postgres and SQLite backends both work:
 *   telegram.bot.<accountId>    sealed { botToken, viperToken, bot, chat?, paused, connectedAt }
 *   telegram.state.<accountId>  gateway state (offset, conversation per chat), not secret
 *   telegram.botowner.<botId>   accountId (one bot belongs to one account)
 *   telegram.accounts           JSON list of connected account ids (started at boot)
 */
export interface BotInfo { readonly id: number; readonly username: string }
export interface PairedChat { readonly id: number; readonly username: string | null; readonly pairedAt: string }
export interface TelegramConnection {
  readonly botToken: string; readonly viperToken: string; readonly bot: BotInfo;
  readonly chat: PairedChat | null; readonly connectedAt: string;
  readonly allowedUsers?: readonly number[];
}
type Store = Pick<AuthStore, "setting" | "saveSetting" | "issue" | "revokeApiToken">;

export class TelegramConnectionError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "TelegramConnectionError"; }
}

const PAIR_MS = 10 * 60_000;
const key = { bot: (id: string) => `telegram.bot.${id}`, state: (id: string) => `telegram.state.${id}`, owner: (botId: number) => `telegram.botowner.${botId}`, accounts: "telegram.accounts" };
export const INTERNAL_TOKEN_LABEL = "Telegram (otomatis)";

function resolveUsers(allowed?: readonly number[], previous?: readonly number[]): readonly number[] | undefined {
  if (allowed) return [...new Set(allowed)];
  return previous ? [...previous] : undefined;
}

function resolveChat(previous: TelegramConnection | null, botId: number): PairedChat | null {
  return previous?.bot.id === botId ? previous.chat : null;
}

export class TelegramConnections {
  private readonly codes = new Map<string, { accountId: string; expiresAt: number }>();

  constructor(private readonly store: Store, private readonly box: SecretBox, private readonly now: () => number = Date.now) {}

  async get(accountId: string): Promise<TelegramConnection | null> {
    const sealed = await this.store.setting(key.bot(accountId));
    if (!sealed) return null;
    try { return JSON.parse(this.box.open(sealed)) as TelegramConnection; } catch { return null; }
  }

  async accounts(): Promise<string[]> {
    try { const list = JSON.parse(await this.store.setting(key.accounts) ?? "[]"); return Array.isArray(list) ? list.filter(id => typeof id === "string") : []; }
    catch { return []; }
  }

  /** Saves a verified bot for the account. Refuses a bot that another account already uses. */
  async connect(accountId: string, botToken: string, bot: BotInfo, allowedUsers?: readonly number[]): Promise<TelegramConnection> {
    const owner = await this.store.setting(key.owner(bot.id));
    if (owner && owner !== accountId) throw new TelegramConnectionError("TELEGRAM_BOT_IN_USE", "Bot ini sudah dipakai akun Viper lain. Buat bot baru di @BotFather.");
    const previous = await this.get(accountId);
    if (previous && previous.bot.id !== bot.id) await this.disconnect(accountId);
    const sameBot = previous?.bot.id === bot.id;
    const viperToken = sameBot ? previous.viperToken : (await this.store.issue(accountId, "api", INTERNAL_TOKEN_LABEL)).token;
    const users = resolveUsers(allowedUsers, previous?.allowedUsers);
    const chat = resolveChat(previous, bot.id);
    const connection: TelegramConnection = { botToken, viperToken, bot, chat,
      ...(users ? { allowedUsers: users } : {}), connectedAt: new Date(this.now()).toISOString() };
    await this.write(accountId, connection);
    await this.store.saveSetting(key.owner(bot.id), accountId);
    await this.setListed(accountId, true);
    return connection;
  }

  /** Removes the bot, the pairing and the gateway state; revokes the internal API token. */
  async disconnect(accountId: string): Promise<void> {
    const connection = await this.get(accountId);
    if (connection) {
      await this.store.revokeApiToken(accountId, tokenDigest(connection.viperToken).slice(0, 12));
      await this.store.saveSetting(key.owner(connection.bot.id), "");
    }
    await this.store.saveSetting(key.bot(accountId), "");
    await this.store.saveSetting(key.state(accountId), "");
    await this.setListed(accountId, false);
    for (const [code, entry] of this.codes) if (entry.accountId === accountId) this.codes.delete(code);
  }

  async update(accountId: string, patch: Partial<Pick<TelegramConnection, "chat" | "allowedUsers">>): Promise<TelegramConnection> {
    const connection = await this.get(accountId);
    if (!connection) throw new TelegramConnectionError("TELEGRAM_NOT_CONNECTED", "Hubungkan bot Telegram dulu.");
    const next = { ...connection, ...patch };
    await this.write(accountId, next);
    return next;
  }

  async setAllowedUsers(accountId: string, userIds: readonly number[]): Promise<TelegramConnection> {
    return this.update(accountId, { allowedUsers: [...new Set(userIds)] });
  }

  async addAllowedUsers(accountId: string, userIds: readonly number[]): Promise<TelegramConnection> {
    const existing = (await this.get(accountId))?.allowedUsers ?? [];
    return this.setAllowedUsers(accountId, [...existing, ...userIds]);
  }

  async removeAllowedUser(accountId: string, userId: number): Promise<TelegramConnection> {
    const existing = (await this.get(accountId))?.allowedUsers ?? [];
    return this.setAllowedUsers(accountId, existing.filter(id => id !== userId));
  }

  async pairChat(accountId: string, chatId: number, username?: string): Promise<TelegramConnection> {
    return this.update(accountId, { chat: { id: chatId, username: username ?? null, pairedAt: new Date(this.now()).toISOString() } });
  }

  /** One-time code for the deep link t.me/<bot>?start=<code>; replaces earlier codes of the account. */
  async pairingCode(accountId: string): Promise<{ code: string; link: string; expiresAt: string }> {
    const connection = await this.get(accountId);
    if (!connection) throw new TelegramConnectionError("TELEGRAM_NOT_CONNECTED", "Hubungkan bot Telegram dulu.");
    for (const [code, entry] of this.codes) if (entry.accountId === accountId || entry.expiresAt < this.now()) this.codes.delete(code);
    const code = randomBytes(12).toString("base64url");
    const expiresAt = this.now() + PAIR_MS;
    this.codes.set(code, { accountId, expiresAt });
    return { code, link: `https://t.me/${connection.bot.username}?start=${code}`, expiresAt: new Date(expiresAt).toISOString() };
  }

  /** Binds the chat when the code is valid, unexpired and belongs to this account; a code works once. */
  async pair(accountId: string, code: string, chatId: number, username?: string): Promise<boolean> {
    const entry = this.codes.get(code);
    if (!entry || entry.accountId !== accountId || entry.expiresAt < this.now()) return false;
    this.codes.delete(code);
    await this.update(accountId, { chat: { id: chatId, username: username ?? null, pairedAt: new Date(this.now()).toISOString() } });
    return true;
  }

  /** Gateway state persisted per account (offset survives restarts, so messages are never handled twice). */
  stateStore(accountId: string): StateStore {
    return {
      load: async () => { try { return parseGatewayState(JSON.parse(await this.store.setting(key.state(accountId)) || "{}")); } catch { return parseGatewayState(null); } },
      save: async (state: GatewayState) => { await this.store.saveSetting(key.state(accountId), JSON.stringify(state)); },
    };
  }

  private write(accountId: string, connection: TelegramConnection) {
    return this.store.saveSetting(key.bot(accountId), this.box.seal(JSON.stringify(connection)));
  }

  private async setListed(accountId: string, listed: boolean) {
    const others = (await this.accounts()).filter(id => id !== accountId);
    await this.store.saveSetting(key.accounts, JSON.stringify(listed ? [...others, accountId] : others));
  }
}
