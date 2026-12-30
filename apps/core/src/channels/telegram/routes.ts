import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { bearer, fail, issues } from "../../auth/http.js";
import type { Account, AuthStore } from "../../auth/store.js";
import { BOT_TOKEN, TelegramApiError, type TelegramAdminPort } from "./api.js";
import { TelegramConnectionError, type TelegramConnection, type TelegramConnections } from "./connections.js";
import type { BotSupervisor } from "./supervisor.js";

/**
 * Settings → Plugins → Telegram (PLAN-CHANNELS): every signed-in user connects their own bot and pairs one private
 * chat. Changes need a browser session; an API token (including the gateway's own) may only read the status.
 */
export const TELEGRAM_BASE = "/api/pro/integrations/telegram";
const connectBody = z.object({
  botToken: z.string().trim().regex(BOT_TOKEN, "Token bot tidak valid (format 123456:ABC...)"),
  allowedUsers: z.array(z.number().int().positive()).optional(),
}).strict();

export interface TelegramRouteDeps {
  readonly store: Pick<AuthStore, "identify">;
  readonly connections: TelegramConnections;
  readonly supervisor: BotSupervisor;
  readonly adminFor: (botToken: string) => TelegramAdminPort;
  /** Owner's instance-wide switch (all channels). */
  readonly channelsEnabled?: () => boolean;
}

type Handler = (account: Account, request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;
function withAccount(deps: TelegramRouteDeps, handler: Handler, sessionOnly = true) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const token = bearer(request) ?? "";
    const account = await deps.store.identify(token);
    if (!account?.onboarded) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again.");
    if (sessionOnly && !token.startsWith("vps_")) return fail(reply, 403, "SESSION_REQUIRED", "Only a signed-in browser session can do this.");
    try { return await handler(account, request, reply); }
    catch (error) {
      if (error instanceof TelegramConnectionError) return fail(reply, 400, error.code, error.message);
      if (error instanceof TelegramApiError) return fail(reply, 400, "TELEGRAM_REJECTED", telegramMessage(error));
      throw error;
    }
  };
}

export function telegramMessage(error: TelegramApiError) {
  if (error.status === 401 || error.status === 404) return "Telegram menolak token ini. Salin ulang token dari @BotFather.";
  if (error.status === 403) return "Bot tidak bisa mengirim ke chat ini. Buka bot di Telegram dan tekan Start.";
  return "Telegram tidak dapat dihubungi. Coba lagi sebentar lagi.";
}

export function registerTelegramRoutes(app: FastifyInstance, deps: TelegramRouteDeps) {
  const enabled = () => deps.channelsEnabled?.() ?? true;
  const view = (account: Account) => status(deps, account.id, enabled());
  app.get(TELEGRAM_BASE, withAccount(deps, view, false));
  app.put(TELEGRAM_BASE, withAccount(deps, async (account, request, reply) => {
    if (!enabled()) return fail(reply, 403, "CHANNELS_DISABLED", "Pemilik Viper menonaktifkan saluran chat.");
    const body = connectBody.safeParse(request.body);
    if (!body.success) return fail(reply, 400, "INVALID_INPUT", issues(body.error));
    const admin = deps.adminFor(body.data.botToken);
    const me = await admin.me();
    await admin.deleteWebhook(); // polling cannot run while a webhook is set
    await deps.connections.connect(account.id, body.data.botToken, { id: me.id, username: me.username }, body.data.allowedUsers);
    await deps.supervisor.start(account.id);
    return view(account);
  }));
  app.post(`${TELEGRAM_BASE}/pair`, withAccount(deps, async (account) => deps.connections.pairingCode(account.id)));
  app.post(`${TELEGRAM_BASE}/pause`, withAccount(deps, async (account) => { await deps.supervisor.setPaused(account.id, true); return view(account); }));
  app.post(`${TELEGRAM_BASE}/resume`, withAccount(deps, async (account) => { await deps.supervisor.setPaused(account.id, false); return view(account); }));
  app.post(`${TELEGRAM_BASE}/test`, withAccount(deps, async (account, _request, reply) => {
    const connection = await deps.connections.get(account.id);
    if (!connection?.chat) return fail(reply, 400, "TELEGRAM_NOT_PAIRED", "Hubungkan chat Telegram Anda dulu.");
    await deps.supervisor.sendTest(account.id, connection);
    return { sent: true };
  }));
  app.delete(TELEGRAM_BASE, withAccount(deps, async (account) => {
    await deps.supervisor.stop(account.id);
    await deps.connections.disconnect(account.id);
    return view(account);
  }));
}

/** What Settings shows. Never the bot token or the internal API token. */
export async function status(deps: Pick<TelegramRouteDeps, "connections" | "supervisor">, accountId: string, enabled = true) {
  const connection: TelegramConnection | null = await deps.connections.get(accountId);
  if (!connection) return { enabled, connected: false as const };
  const bot = deps.supervisor.status(accountId);
  return { enabled, connected: true as const, bot: connection.bot, connectedAt: connection.connectedAt,
    chat: connection.chat ? { username: connection.chat.username, pairedAt: connection.chat.pairedAt } : null,
    allowedUsers: connection.allowedUsers ?? [],
    paused: await deps.supervisor.paused(accountId), state: bot.state, lastError: bot.lastError };
}
