import { EngineClientFailure } from "viper-engine";
import { TelegramApiError, type TelegramPort, type TelegramUpdate } from "./api.js";
import type { GatewayState } from "./state.js";

/** Recheck open cards even while Telegram is waiting for a new incoming message. */
export async function pollUpdates(api: TelegramPort, offset: number, timeout: number, signal: AbortSignal, reconcile: () => void) {
  const timer = timeout > 0 ? setInterval(reconcile, 1_500) : undefined;
  timer?.unref();
  try { return await api.updates(offset, timeout, signal); }
  finally { clearInterval(timer); }
}

export const telegramUpdateKey = (chatId: number, updateId: number) => `tg-${chatId}-${updateId}`;

export async function consumeUpdates(
  state: GatewayState, updates: readonly TelegramUpdate[], signal: AbortSignal,
  handle: (update: TelegramUpdate) => Promise<unknown>, persist: () => Promise<void>,
  report: (update: TelegramUpdate, error: unknown) => Promise<void>,
): Promise<void> {
  for (const update of updates) {
    if (signal.aborted) return;
    if (update.update_id < state.offset) continue;
    try { await handle(update); }
    catch (error) { await report(update, error); }
    if (!signal.aborted) await commitOffset(state, update.update_id + 1, persist);
  }
}

async function commitOffset(state: GatewayState, offset: number, persist: () => Promise<void>) {
  const previous = state.offset;
  state.offset = offset;
  try { await persist(); }
  catch (error) { state.offset = previous; throw error; }
}

const permanentCoreInput = new Set(["INVALID_REQUEST", "PAYLOAD_TOO_LARGE", "NOT_FOUND", "IDEMPOTENCY_CONFLICT"]);
const undeliverable = (error: unknown): boolean => error instanceof TelegramApiError && [400, 403].includes(error.status);

/** Pro's model guard returns a 409 outside the Engine API's error schema. */
export function rejectedRunModel(error: unknown): boolean {
  return error instanceof EngineClientFailure && error.code === "HTTP_ERROR" && error.status === 409;
}

export async function reportUpdateFailure(api: TelegramPort, update: TelegramUpdate, error: unknown): Promise<void> {
  if (undeliverable(error)) return;
  if (!(error instanceof EngineClientFailure)) throw error;
  const notice = coreInputNotice(error);
  if (!notice) throw error;
  const chatId = update.message?.chat.id;
  if (chatId === undefined) return;
  try { await api.send(chatId, notice); }
  catch (deliveryError) { if (!undeliverable(deliveryError)) throw deliveryError; }
}

export function coreInputNotice(error: EngineClientFailure): string | undefined {
  if (error.recovery?.action === "retry_later") return undefined;
  if (rejectedRunModel(error)) return "Model aktif tidak dapat menjalankan tugas dari Telegram. Ketik /model untuk memilih model lain.";
  if (error.code === "INVALID_STATE") return "Percakapan ini masih memiliki pekerjaan aktif. Coba lagi setelah pekerjaan selesai.";
  if (permanentCoreInput.has(error.code)) return "Core menolak permintaan ini. Periksa isi pesan, atau gunakan /new jika percakapannya sudah tidak tersedia.";
  return undefined;
}
