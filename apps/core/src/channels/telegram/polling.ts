import type { TelegramPort } from "./api.js";

/** Recheck open cards even while Telegram is waiting for a new incoming message. */
export async function pollUpdates(api: TelegramPort, offset: number, timeout: number, signal: AbortSignal, reconcile: () => void) {
  const timer = timeout > 0 ? setInterval(reconcile, 1_500) : undefined;
  timer?.unref();
  try { return await api.updates(offset, timeout, signal); }
  finally { clearInterval(timer); }
}
