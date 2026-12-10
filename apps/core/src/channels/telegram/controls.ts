import type { ApprovalMode } from "../../auth/approval-mode.js";
import type { InlineButton } from "./api.js";
import type { ChatState } from "./state.js";

export function telegramWebUrl(env: NodeJS.ProcessEnv): string | undefined {
  const value = env.VIPER_TELEGRAM_WEB_URL?.trim() || env.VIPER_PUBLIC_URL?.trim();
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return undefined;
    return url.origin;
  } catch { return undefined; }
}

export function webChatLink(base: string | undefined, conversationId?: string, settings = false) {
  if (!base) return undefined;
  const path = conversationId ? `/chat/${encodeURIComponent(conversationId)}` : "/chat";
  return new URL(settings ? `${path}?settings=general` : path, base).href;
}

export function stopRunId(data?: string) {
  return /^stop:([\w.-]{1,59})$/.exec(data ?? "")?.[1];
}

export function stopButton(runId?: string): InlineButton[] {
  return runId && stopRunId(`stop:${runId}`) ? [{ text: "⏹ Hentikan tugas ini", callback_data: `stop:${runId}` }] : [];
}

export function statusMessage(chat: ChatState, paused: boolean, maxAutoContinue: number, mode: ApprovalMode | undefined, webUrl?: string) {
  const modeLabel = mode === "always_allow" ? "Selalu izinkan" : mode === "ask" ? "Tanya izin" : "Belum dapat dibaca";
  const approvals = Object.keys(chat.approvalCards ?? {}).length;
  const settings = webChatLink(webUrl, undefined, true);
  const buttons = [...stopButton(chat.activeRunId)];
  if (settings) buttons.push({ text: "Buka pengaturan", url: settings });
  return {
    text: [paused ? "⏸ Viper dijeda" : "▶️ Viper aktif", activityLabel(chat, approvals), `Mode persetujuan: ${modeLabel}`,
      `Persetujuan menunggu: ${approvals}`, `Lanjut otomatis: maksimal ${maxAutoContinue} kali per permintaan.`,
      ...(settings ? [] : ["Ubah mode persetujuan di Pengaturan Web → Umum."])].join("\n"),
    buttons: buttons.length ? buttons.map(button => [button]) : undefined,
  };
}

function activityLabel(chat: ChatState, approvals: number): string {
  if (!chat.activeRunId) return "Tidak ada tugas aktif";
  if (chat.waitingRunId) return "Menunggu jawaban";
  return approvals ? "Menunggu persetujuan" : "Sedang berjalan";
}
