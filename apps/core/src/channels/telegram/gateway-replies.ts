import type { GatewayDeps } from "./gateway-types.js";
import type { RunOutcome } from "./runs.js";
import type { ChatState } from "./state.js";

export async function modelReply(deps: GatewayDeps, args: string): Promise<string> {
  if (!deps.model) return "Pemilih model belum tersedia.";
  return deps.model(args || undefined).catch(() => "Gagal mengakses model.");
}

export async function schedulesReply(deps: GatewayDeps, chat: ChatState): Promise<string> {
  if (!deps.followups || !chat.conversationId) return "Belum ada jadwal.";
  const items = await deps.followups(chat.conversationId).catch(() => []);
  if (!items.length) return "Belum ada jadwal. Minta saja, mis. \"ingatkan saya 30 menit lagi cek build\".";
  return ["⏰ Jadwal aktif:", ...items.map(item => `• ${item.dueAt} (${item.phase}) — ${item.prompt.slice(0, 80)}`)].join("\n");
}

export async function usageReply(deps: GatewayDeps): Promise<string> {
  if (!deps.usage) return "Laporan usage belum tersedia.";
  return deps.usage().catch(() => "Gagal mengambil usage.");
}

export function message(error: unknown) { return error instanceof Error ? error.message.slice(0, 300) : "unknown error"; }

export function finalText({ status, text }: Extract<RunOutcome, { kind: "final" }>): string {
  if (status === "cancelled") return "⏹ Pekerjaan dibatalkan.";
  if (text) return text;
  if (status === "failed") return "⚠️ Pekerjaan gagal. Detail ada di UI.";
  if (status === "partial") return "⏸ Pekerjaan belum selesai. Detail ada di UI.";
  return "Selesai.";
}
