import type { ApprovalMode } from "../../auth/approval-mode.js";
import type { InlineButton, TelegramPort } from "./api.js";
import { modeButtons, statusMessage } from "./controls.js";
import type { ChatState } from "./state.js";

/** Both texts are deliberate: turning this on removes the confirmation step for every tool in Web, DM and groups. */
export function modeChangedText(mode: ApprovalMode, scope: "dm" | "group" = "dm"): string {
  if (mode === "ask_risky") return "🛡 Rem aktif. Di Telegram semua jalan sendiri kecuali yang dikenali sebagai hapus, kirim, push, restart, " +
    "mematikan proses, atau mesin lain. Ini pencegah kekeliruan, bukan pengaman: aksi di dalam skrip bisa lolos. Di Web semua masih bertanya.";
  if (mode !== "always_allow") return "✅ Tanya izin aktif. Setiap tool yang butuh izin akan meminta persetujuan.";
  const group = scope === "group" ? " Di grup, hanya pemilik yang bisa mengubah mode ini." : "";
  return `✅ Selalu izinkan aktif. Tool berjalan tanpa bertanya di Web, DM, dan grup.${group} Kembalikan dengan /tanya.`;
}

/** Everything the approval-mode controls need from the gateway; keeps the update loop thin. */
export interface ModeDeps {
  readonly api: TelegramPort;
  readonly writeApprovalMode?: (mode: ApprovalMode) => Promise<void>;
  readonly readApprovalMode?: (signal?: AbortSignal) => Promise<ApprovalMode>;
  readonly maxAutoContinue: number;
  readonly webUrl?: string;
  readonly log?: (event: Record<string, unknown>) => void;
}

/** Applies one account-wide approval mode and reports it; never throws into the update loop. */
export async function changeApprovalMode(chatId: number, deps: ModeDeps, mode: ApprovalMode | undefined, queryId?: string,
  scope: "dm" | "group" = "dm") {
  if (!mode) return;
  if (queryId) await deps.api.answer(queryId, "Mengubah mode…").catch(() => undefined);
  if (!deps.writeApprovalMode) { await deps.api.send(chatId, "Ubah mode persetujuan di Pengaturan Web."); return; }
  try { await deps.writeApprovalMode(mode); }
  catch { await deps.api.send(chatId, "Mode persetujuan belum bisa diubah. Coba lagi."); return; }
  deps.log?.({ event: "telegram_approval_mode_changed", chatId, mode, scope });
  await deps.api.send(chatId, modeChangedText(mode, scope));
}

export async function sendStatus(chatId: number, chat: ChatState, paused: boolean, deps: ModeDeps, signal: AbortSignal,
  scope: "dm" | "group" = "dm") {
  const mode = await deps.readApprovalMode?.(signal).catch(() => undefined);
  const modeRow: InlineButton[] = modeButtons(mode, deps.writeApprovalMode !== undefined, scope);
  const status = statusMessage(chat, paused, deps.maxAutoContinue, mode, deps.webUrl, modeRow, scope);
  await deps.api.send(chatId, status.text, status.buttons);
}