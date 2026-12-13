import type { TelegramPort } from "./api.js";
import type { TelegramEngineClient } from "./deps.js";

type Cancellation = "cancelled" | "finished" | undefined;

export async function stopTelegramRun(api: TelegramPort, queryId: string, chatId: number, runId: string, activeRunId: string | undefined,
  cancel: () => Promise<Cancellation>) {
  if (activeRunId !== runId) return api.answer(queryId, "Tugas ini sudah tidak aktif.");
  await api.answer(queryId, "Mengirim permintaan penghentian…").catch(() => undefined);
  const stopped = await cancel();
  if (stopped === "finished") {
    await api.send(chatId, "Tugas ini sudah selesai. Hasilnya akan tetap dikirim.");
    return;
  }
  await api.send(chatId, stopped ? "⏹ Permintaan penghentian tugas dikirim." : "Penghentian belum berhasil. Coba lagi.");
}

export async function cancelTelegramRun(client: TelegramEngineClient, runId: string,
  finish: () => Promise<void>, reportFailure: (error: unknown) => void): Promise<Cancellation> {
  try {
    const snapshot = await client.cancel(runId, { signal: AbortSignal.timeout(10_000) });
    if (["completed", "partial", "failed"].includes(snapshot.status)) return "finished";
    await finish();
    return "cancelled";
  } catch (error) {
    reportFailure(error);
    return undefined;
  }
}
