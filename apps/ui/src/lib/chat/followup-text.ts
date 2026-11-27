/**
 * The engine stores a scheduled follow-up's prompt as a user-role message (that is how a run starts). The core marks it with a fixed
 * prefix (apps/core/src/followups/store.ts followupMessageText); the chat shows it as Viper's own system card, never as the user's bubble.
 */
const PREFIX = /^\[Lanjutan terjadwal\b[^\]]*\]\s*/;
const META = /pada\s+(\S+)\s+\(rantai\s+(\d+)\/(\d+)\)/;

export interface ScheduledPrompt {
  /** The note Viper wrote for its future self. */
  readonly task: string;
  readonly createdAt?: string;
  readonly chain?: { readonly depth: number; readonly max: number };
}

export function parseScheduledPrompt(text: string): ScheduledPrompt | null {
  const head = PREFIX.exec(text);
  if (!head) return null;
  const meta = META.exec(head[0]);
  return {
    task: text.slice(head[0].length).trim(),
    ...(meta ? { createdAt: meta[1], chain: { depth: Number(meta[2]), max: Number(meta[3]) } } : {}),
  };
}

/** "dalam 42 dtk" / "dalam 3 mnt" / "sebentar lagi" / "menunggu run selesai" for a pending follow-up. */
export function dueLabel(dueAt: string, now: number): string {
  const due = Date.parse(dueAt);
  if (!Number.isFinite(due)) return "";
  const seconds = Math.ceil((due - now) / 1000);
  if (seconds <= 0) return "menunggu giliran";
  if (seconds < 60) return `dalam ${seconds} dtk`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `dalam ${minutes} mnt`;
  return `pukul ${new Date(due).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}`;
}
