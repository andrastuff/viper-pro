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

async function sendTelegramNotification(deps: NotificationRouterDeps, accountId: string, input: DirectNotification): Promise<boolean> {
  const conn = await deps.telegram.connections.get(accountId);
  if (!conn?.chat?.id) return false;
  const api = new TelegramApi(conn.botToken);
  await api.send(conn.chat.id, `${input.title}\n\n${input.message.slice(0, 3500)}`);
  return true;
}

async function sendEmailNotification(deps: NotificationRouterDeps, accountId: string, input: DirectNotification): Promise<boolean> {
  await deps.email.emails.send(accountId, {
    ...(input.target ? { to: input.target } : {}),
    subject: `[Viper Pro] ${input.title}`,
    body: input.message,
  });
  return true;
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
  const telegramSent = wantsTelegram ? await sendTelegramNotification(deps, accountId, input) : false;
  const emailSent = wantsEmail ? await sendEmailNotification(deps, accountId, input) : false;
  return { telegramSent, emailSent };
}

export function createScheduleNotifier(deps: NotificationRouterDeps) {
  return async (payload: DeliveryPayload) => {
    const waiting = payload.status === "waiting_for_input", outcome = payload.outcome ?? payload.status;
    const heading = waiting ? `[${payload.scheduleName}] ❓ menunggu jawaban` : `[${payload.scheduleName}] ${outcome}`;
    await notifyUserChannel(deps, payload.scope.actorId, {
      channel: payload.channel,
      title: heading,
      message: waiting
        ? `Jadwal otomatis "${payload.scheduleName}" berhenti untuk bertanya. Jawab di Viper (daftar "Menunggu jawaban" di sidebar).\n\n${payload.text}`
        : `Jadwal otomatis "${payload.scheduleName}": ${outcome}.\n\n${payload.text}`,
      target: payload.target,
    });
  };
}
