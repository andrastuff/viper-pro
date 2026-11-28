import type { AuthStore } from "../auth/store.js";
import type { EmailStore } from "./email/store.js";
import { TelegramApi } from "./telegram/api.js";
import type { TelegramConnections } from "./telegram/connections.js";
import type { DeliveryPayload } from "../multi-agent/schedules.js";

export interface NotificationRouterDeps {
  readonly accounts: Pick<AuthStore, "byActorId" | "owner">;
  readonly telegram: { readonly connections: TelegramConnections };
  readonly email: { readonly emails: EmailStore };
}

async function resolveAccountId(accounts: NotificationRouterDeps["accounts"], actorId: string): Promise<string | null> {
  const acc = await accounts.byActorId(actorId);
  if (acc) return acc.id;
  const owner = await accounts.owner();
  return owner?.id ?? null;
}

export interface DirectNotification {
  readonly channel: "none" | "telegram" | "email" | "both";
  readonly title: string;
  readonly message: string;
  readonly target?: string | null | undefined;
}

export async function notifyUserChannel(
  deps: NotificationRouterDeps,
  actorId: string,
  input: DirectNotification,
): Promise<{ readonly telegramSent: boolean; readonly emailSent: boolean }> {
  if (input.channel === "none") return { telegramSent: false, emailSent: false };
  const accountId = await resolveAccountId(deps.accounts, actorId);
  if (!accountId) return { telegramSent: false, emailSent: false };

  const wantsTelegram = input.channel === "telegram" || input.channel === "both";
  const wantsEmail = input.channel === "email" || input.channel === "both";
  let telegramSent = false;
  let emailSent = false;

  if (wantsTelegram) {
    const conn = await deps.telegram.connections.get(accountId);
    if (conn?.chat?.id) {
      const api = new TelegramApi(conn.botToken);
      await api.send(conn.chat.id, `${input.title}\n\n${input.message.slice(0, 3500)}`);
      telegramSent = true;
    }
  }

  if (wantsEmail) {
    await deps.email.emails.send(accountId, {
      ...(input.target ? { to: input.target } : {}),
      subject: `[Viper Pro] ${input.title}`,
      body: input.message,
    });
    emailSent = true;
  }

  return { telegramSent, emailSent };
}

export function createScheduleNotifier(deps: NotificationRouterDeps) {
  return async (payload: DeliveryPayload) => {
    const heading = `[${payload.scheduleName}] (${payload.status})`;
    await notifyUserChannel(deps, payload.scope.actorId, {
      channel: payload.channel,
      title: heading,
      message: `Jadwal otomatis "${payload.scheduleName}" selesai (status: ${payload.status}).\n\n${payload.text}`,
      target: payload.target,
    });
  };
}
