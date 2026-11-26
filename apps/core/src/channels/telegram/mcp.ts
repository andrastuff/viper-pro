import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TrustedScope } from "viper-engine";
import { BOT_TOKEN, TelegramApi, type TelegramAdminPort } from "./api.js";
import type { TelegramConnections } from "./connections.js";
import type { BotSupervisor } from "./supervisor.js";
import type { AuthStore } from "../../auth/store.js";
import { status as fetchStatus } from "./routes.js";
import { toolFailure } from "../../server/tool-errors.js";

export interface TelegramMcpDeps {
  readonly connections: TelegramConnections;
  readonly supervisor: BotSupervisor;
  readonly store: Pick<AuthStore, "byActorId" | "owner">;
  readonly adminFor?: ((token: string) => TelegramAdminPort) | undefined;
  readonly channelsEnabled?: (() => boolean) | undefined;
}

const json = (data: Record<string, unknown>, isError = false) => ({
  isError,
  structuredContent: { kind: "viper_telegram_v1", ...data },
  content: [{ type: "text" as const, text: isError ? "Telegram command failed." : (typeof data.message === "string" ? data.message : "Telegram operation succeeded.") }],
});

async function resolveAccountId(store: Pick<AuthStore, "byActorId" | "owner">, scope?: TrustedScope): Promise<string> {
  if (scope?.actorId) {
    const account = await store.byActorId(scope.actorId);
    if (account) return account.id;
  }
  const owner = await store.owner();
  if (owner) return owner.id;
  throw new Error("No authenticated account found for Telegram channel management.");
}

function parseUserIds(input?: number | readonly number[] | string): number[] {
  if (input === undefined) return [];
  if (typeof input === "number") return [input];
  if (typeof input === "string") {
    return input.split(",").map((s: string) => Number(s.trim())).filter((n: number) => Number.isInteger(n) && n > 0);
  }
  return input.filter((n: number) => Number.isInteger(n) && n > 0);
}

function registerStatusAndSetupTools(server: McpServer, deps: TelegramMcpDeps, scope?: TrustedScope) {
  const enabled = () => deps.channelsEnabled?.() ?? true;
  const adminFactory = deps.adminFor ?? (token => new TelegramApi(token));

  server.registerTool("telegram_channel_status", {
    description: "Check the live status of this account's Telegram bot integration (connected bot username, paired chat, allowed user IDs, and running/paused state).",
    inputSchema: z.object({}).strict(),
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const accountId = await resolveAccountId(deps.store, scope);
      const res = await fetchStatus(deps, accountId, enabled());
      const message = res.connected
        ? `Bot Telegram @${res.bot.username} terhubung (${res.paused ? "dijeda" : "aktif"})${res.chat ? `, paired dengan @${res.chat.username ?? "user"}` : ""}. Allowed users: ${res.allowedUsers.length ? res.allowedUsers.join(", ") : "semua (belum dibatasi)"}.`
        : "Belum ada bot Telegram yang terhubung untuk akun ini.";
      return json({ ...res, message });
    } catch (error) { return toolFailure(error); }
  });

  server.registerTool("telegram_channel_setup", {
    description: "Connect a Telegram bot using a bot token from @BotFather, and set allowed Telegram User IDs (strict allowlist access control). Automatically deletes old webhooks and starts long-polling.",
    inputSchema: z.object({
      botToken: z.string().trim().regex(BOT_TOKEN, "Token bot tidak valid (format 123456:ABC...)"),
      allowedUserIds: z.union([z.array(z.number().int().positive()), z.number().int().positive(), z.string()]).optional(),
    }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async args => {
    try {
      if (!enabled()) throw new Error("Saluran chat Telegram dinonaktifkan oleh konfigurasi instance.");
      const accountId = await resolveAccountId(deps.store, scope);
      const admin = adminFactory(args.botToken);
      const me = await admin.me();
      await admin.deleteWebhook();
      const users = parseUserIds(args.allowedUserIds);
      const conn = await deps.connections.connect(accountId, args.botToken, { id: me.id, username: me.username }, users);
      await deps.supervisor.start(accountId);
      const message = `✅ Bot Telegram @${me.username} berhasil dihubungkan! Allowed User IDs: ${users.length ? users.join(", ") : "belum diatur (buka /start di Telegram)"}. URL: https://t.me/${me.username}`;
      return json({ connected: true, bot: conn.bot, allowedUsers: conn.allowedUsers ?? [], message });
    } catch (error) { return toolFailure(error); }
  });
}

function registerControlTools(server: McpServer, deps: TelegramMcpDeps, scope?: TrustedScope) {
  server.registerTool("telegram_channel_allow_user", {
    description: "Add one or more numeric Telegram User IDs to the allowed users list (strict ID allowlist). Users find their ID from @userinfobot on Telegram. Once allowed, they can interact with Viper via Telegram.",
    inputSchema: z.object({
      userIds: z.union([z.array(z.number().int().positive()), z.number().int().positive(), z.string()]),
    }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async args => {
    try {
      const accountId = await resolveAccountId(deps.store, scope);
      const users = parseUserIds(args.userIds);
      if (!users.length) throw new Error("Berikan minimal satu numeric Telegram User ID yang valid.");
      const conn = await deps.connections.addAllowedUsers(accountId, users);
      await deps.supervisor.start(accountId);
      const message = `✅ User ID [${users.join(", ")}] berhasil diizinkan. Total allowed users: ${(conn.allowedUsers ?? []).join(", ")}.`;
      return json({ allowedUsers: conn.allowedUsers ?? [], message });
    } catch (error) { return toolFailure(error); }
  });

  server.registerTool("telegram_channel_remove_user", {
    description: "Remove a numeric Telegram User ID from the allowed users list. That user will no longer be permitted to message the bot.",
    inputSchema: z.object({ userId: z.number().int().positive() }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async args => {
    try {
      const accountId = await resolveAccountId(deps.store, scope);
      const conn = await deps.connections.removeAllowedUser(accountId, args.userId);
      await deps.supervisor.start(accountId);
      const message = `✅ User ID ${args.userId} dihapus dari daftar allowed users. Sisa: ${(conn.allowedUsers ?? []).join(", ")}.`;
      return json({ allowedUsers: conn.allowedUsers ?? [], message });
    } catch (error) { return toolFailure(error); }
  });

  server.registerTool("telegram_channel_pause", {
    description: "Pause or resume the Telegram bot polling loop (kill switch). When paused, no new runs are executed from Telegram.",
    inputSchema: z.object({ paused: z.boolean() }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async args => {
    try {
      const accountId = await resolveAccountId(deps.store, scope);
      await deps.supervisor.setPaused(accountId, args.paused);
      const message = args.paused ? "⏸ Bot Telegram berhasil dijeda (kill switch)." : "▶️ Bot Telegram berhasil diaktifkan kembali.";
      return json({ paused: args.paused, message });
    } catch (error) { return toolFailure(error); }
  });

  server.registerTool("telegram_channel_disconnect", {
    description: "Disconnect and remove the Telegram bot integration from this account.",
    inputSchema: z.object({}).strict(),
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async () => {
    try {
      const accountId = await resolveAccountId(deps.store, scope);
      await deps.supervisor.stop(accountId);
      await deps.connections.disconnect(accountId);
      return json({ disconnected: true, message: "Bot Telegram berhasil diputuskan dari akun ini." });
    } catch (error) { return toolFailure(error); }
  });
}

export function registerTelegramTools(server: McpServer, deps: TelegramMcpDeps, scope?: TrustedScope) {
  registerStatusAndSetupTools(server, deps, scope);
  registerControlTools(server, deps, scope);
}
