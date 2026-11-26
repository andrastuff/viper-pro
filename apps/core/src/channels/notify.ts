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

export function createScheduleNotifier(deps: NotificationRouterDeps) {
  return async (payload: DeliveryPayload) => {
    const accountId = await resolveAccountId(deps.accounts, payload.scope.actorId);
    if (!accountId) return;

    const wantsTelegram = payload.channel === "telegram" || payload.channel === "both";
    const wantsEmail = payload.channel === "email" || payload.channel === "both";
    const heading = `[${payload.scheduleName}] (${payload.status})`;

    if (wantsTelegram) {
      const conn = await deps.telegram.connections.get(accountId);
      if (conn?.chat?.id) {
        const api = new TelegramApi(conn.botToken);
        await api.send(conn.chat.id, `${heading}\n\n${payload.text.slice(0, 3500)}`);
      }
    }

    if (wantsEmail) {
      await deps.email.emails.send(accountId, {
        ...(payload.target ? { to: payload.target } : {}),
        subject: `[Viper Pro] ${heading}`,
        body: `Jadwal otomatis "${payload.scheduleName}" selesai (status: ${payload.status}).\n\n${payload.text}`,
      });
    }
  };
}
