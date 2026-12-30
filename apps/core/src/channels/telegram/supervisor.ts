import { TelegramApiError, type TelegramPort } from "./api.js";
import { setTimeout as delay } from "node:timers/promises";
import type { TelegramConnection, TelegramConnections } from "./connections.js";
import { ADOPT_POLL_MS } from "./adopt.js";
import { TelegramGateway, type TelegramEngineClient } from "./gateway.js";
import type { FollowOptions } from "./runs.js";
import type { ApprovalMode } from "../../auth/approval-mode.js";
import type { AttachmentTarget } from "./inbound-media.js";

export type BotState = "running" | "stopped" | "token_revoked" | "conflict" | "error";
export interface BotStatus { readonly state: BotState; readonly lastError: string | null; readonly lastActivityAt: string | null }

export interface SupervisorDeps {
  readonly connections: TelegramConnections;
  readonly apiFor: (botToken: string) => TelegramPort;
  /** Engine client acting as the account (its internal API token). */
  readonly clientFor: (viperToken: string) => TelegramEngineClient;
  readonly maxAutoContinue: number;
  readonly readApprovalMode?: (accountId: string) => Promise<ApprovalMode>;
  readonly writeApprovalMode?: (accountId: string, mode: ApprovalMode) => Promise<void>;
  readonly webUrl?: string;
  readonly inboundDir?: string;
  /** Analyst accounts answer every member of an activated group and keep received files in their own inbox; undefined for others. */
  readonly analyst?: (accountId: string) => Promise<Pick<AttachmentTarget, "inbox"> | undefined>;
  /** Agents built in Settings: their own input folder, and whether every group member may ask; undefined for others. */
  readonly agent?: (accountId: string) => Promise<({ readonly openGroups?: true; readonly memoryCards?: true } & AttachmentTarget) | undefined>;
  readonly follow?: FollowOptions;
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly pollTimeoutSec?: number;
  readonly log?: (event: Record<string, unknown>) => void;
}

interface Runner { readonly gateway: TelegramGateway; readonly abort: AbortController; readonly chats: Set<number>; status: BotStatus; done: Promise<void> }

const pause = (ms: number, signal: AbortSignal) => delay(ms, undefined, { signal }).catch(() => undefined);

/** Network errors surface as a bare "fetch failed"; the real reason (ETIMEDOUT, ECONNRESET, ...) lives in error.cause. */
function describeCause(error: unknown): string | undefined {
  const cause = error instanceof Error ? (error as { cause?: unknown }).cause : undefined;
  if (!cause || typeof cause !== "object") return undefined;
  const item = cause as { code?: unknown; message?: unknown; errors?: unknown };
  const own = typeof item.code === "string" ? item.code : typeof item.message === "string" ? item.message.slice(0, 80) : "";
  const nested = Array.isArray(item.errors)
    ? item.errors.map(entry => (entry as { code?: unknown })?.code).filter((code): code is string => typeof code === "string")
    : [];
  return [own, ...nested].filter(Boolean).join(",").slice(0, 160) || undefined;
}

/**
 * One long-poll loop per connected bot (PLAN-CHANNELS). Each loop acts only as its own account and only for the one
 * paired private chat. Telegram 401 (token revoked) stops the loop; 409 (another poller on the same bot, e.g. the old
 * standalone process) and other errors back off and retry. Status is kept for Settings.
 */
export class BotSupervisor {
  private readonly runners = new Map<string, Runner>();

  constructor(private readonly deps: SupervisorDeps) {}

  async startAll() { for (const accountId of await this.deps.connections.accounts()) await this.start(accountId).catch(() => undefined); }

  async start(accountId: string): Promise<void> {
    await this.stop(accountId);
    const connection = await this.deps.connections.get(accountId);
    if (!connection) return;
    const chats = new Set<number>(connection.chat ? [connection.chat.id] : []);
    const allowedUsers = new Set<number>(connection.allowedUsers ?? []);
    const gateway = await new TelegramGateway({
      api: this.deps.apiFor(connection.botToken), client: this.deps.clientFor(connection.viperToken),
      store: this.deps.connections.stateStore(accountId), allowedChats: chats, allowedUsers,
      maxAutoContinue: this.deps.maxAutoContinue,
      ...(this.deps.readApprovalMode ? { readApprovalMode: () => this.deps.readApprovalMode!(accountId) } : {}),
      ...(this.deps.writeApprovalMode ? { writeApprovalMode: mode => this.deps.writeApprovalMode!(accountId, mode) } : {}),
      ...(this.deps.webUrl ? { webUrl: this.deps.webUrl } : {}),
      ...await this.audience(accountId),
      pair: (chatId, code, username) => this.pair(accountId, chats, chatId, code, username),
      pairUser: (chatId, userId, username) => this.pairUser(accountId, chats, chatId, userId, username),
      ...(this.deps.follow ? { follow: this.deps.follow } : {}), adoptPollMs: ADOPT_POLL_MS, log: event => this.log({ ...event, accountId }),
    }).init();
    const runner: Runner = { gateway, abort: new AbortController(), chats, status: { state: "running", lastError: null, lastActivityAt: null }, done: Promise.resolve() };
    runner.done = this.loop(accountId, runner);
    // Register the `/` menu outside the polling loop so a Telegram hiccup cannot delay updates.
    void runner.gateway.syncCommands();
    this.runners.set(accountId, runner);
  }

  private async audience(accountId: string): Promise<{ openGroups?: true; memoryCards?: true } & AttachmentTarget> {
    // Agent settings come first: an adopted analyst account follows them, not the analyst defaults.
    const agent = await this.deps.agent?.(accountId);
    if (agent) return agent;
    const analyst = await this.deps.analyst?.(accountId);
    if (analyst) return { openGroups: true, ...analyst };
    return this.deps.inboundDir ? { inboundDir: this.deps.inboundDir } : {};
  }

  async stop(accountId: string): Promise<void> {
    const runner = this.runners.get(accountId);
    if (!runner) return;
    this.runners.delete(accountId);
    runner.abort.abort();
    await Promise.all([runner.done, runner.gateway.close()]);
  }

  async stopAll() { await Promise.all([...this.runners.keys()].map(id => this.stop(id))); }

  /** Kill switch for one account (Settings → Jeda / Aktifkan). Same effect as /stop and /resume in the chat. */
  async setPaused(accountId: string, paused: boolean): Promise<boolean> {
    const runner = this.runners.get(accountId);
    if (runner) { await runner.gateway.setPaused(paused); return true; }
    const store = this.deps.connections.stateStore(accountId);
    const state = await store.load();
    await store.save({ ...state, paused });
    return false;
  }

  async paused(accountId: string): Promise<boolean> {
    return this.runners.get(accountId)?.gateway.paused ?? (await this.deps.connections.stateStore(accountId).load()).paused;
  }

  status(accountId: string): BotStatus { return this.runners.get(accountId)?.status ?? { state: "stopped", lastError: null, lastActivityAt: null }; }

  async sendTest(accountId: string, connection: TelegramConnection): Promise<void> {
    if (!connection.chat) throw new Error("No paired chat");
    await this.deps.apiFor(connection.botToken).send(connection.chat.id, "👋 Pesan uji dari Viper. Koneksi Telegram berfungsi.");
    const runner = this.runners.get(accountId);
    if (runner) runner.status = { ...runner.status, lastActivityAt: new Date().toISOString() };
  }

  private async pair(accountId: string, chats: Set<number>, chatId: number, code: string, username?: string) {
    if (chats.size > 0) return false; // one private chat per account; disconnect to pair another
    const paired = await this.deps.connections.pair(accountId, code, chatId, username);
    if (paired) chats.add(chatId);
    return paired;
  }

  private async pairUser(accountId: string, chats: Set<number>, chatId: number, _userId: number, username?: string) {
    if (chats.size > 0) return false;
    await this.deps.connections.pairChat(accountId, chatId, username);
    chats.add(chatId);
    return true;
  }

  private async loop(accountId: string, runner: Runner) {
    const sleep = this.deps.sleep ?? pause;
    while (!runner.abort.signal.aborted) {
      try {
        await runner.gateway.poll(this.deps.pollTimeoutSec ?? 25, runner.abort.signal);
        runner.status = { state: "running", lastError: null, lastActivityAt: runner.status.lastActivityAt };
      } catch (error) {
        if (runner.abort.signal.aborted) return;
        const wait = this.failed(accountId, runner, error);
        if (wait === undefined) { await runner.gateway.close(); return; }
        await sleep(wait, runner.abort.signal);
      }
    }
  }

  /** Records the failure; returns how long to wait before retrying, or undefined to stop the loop. */
  private failed(accountId: string, runner: Runner, error: unknown): number | undefined {
    const status = error instanceof TelegramApiError ? error.status : 0;
    const message = error instanceof Error ? error.message.slice(0, 200) : "unknown error";
    const state: BotState = status === 401 || status === 404 ? "token_revoked" : status === 409 ? "conflict" : "error";
    runner.status = { state, lastError: message, lastActivityAt: runner.status.lastActivityAt };
    const cause = describeCause(error);
    this.log({ event: "telegram_poll_failed", accountId, state, error: message, ...(cause ? { cause } : {}) });
    if (state === "token_revoked") return undefined;
    return state === "conflict" ? 30_000 : 5_000;
  }

  private log(event: Record<string, unknown>) { (this.deps.log ?? (value => console.log(JSON.stringify(value))))(event); }
}
