import { describe, expect, it } from "vitest";
import { autoContinueAllowed, isLimitNotice, limitNoticeDetails } from "./auto-continue";
import type { ChatMessage } from "./types";

const LIMIT = "Pekerjaan dihentikan karena mencapai batas token untuk mode ini. Ketik **lanjut** untuk melanjutkan.";
let seq = 0;
const user = (text: string): ChatMessage => ({ id: `u${++seq}`, role: "user", text, createdAt: seq, streaming: false, tools: [] });
const bot = (text: string): ChatMessage => ({ id: `a${++seq}`, role: "assistant", text, createdAt: seq, streaming: false, tools: [] });

describe("isLimitNotice & limitNoticeDetails", () => {
  it("recognises the engine limit notice, distinguishes context limit, and ignores normal answers", () => {
    expect(isLimitNotice(LIMIT)).toBe(true);
    expect(isLimitNotice("Selesai, semua test lulus.")).toBe(false);
    expect(isLimitNotice("")).toBe(false);

    const ctx = limitNoticeDetails("Pekerjaan dihentikan karena mencapai batas ukuran konteks untuk mode ini. Ketik **lanjut** untuk melanjutkan.");
    expect(ctx.label).toBe("Permintaan terlalu besar");
    expect(ctx.retrySafe).toBe(false);

    const steps = limitNoticeDetails("Pekerjaan dihentikan karena mencapai batas langkah.");
    expect(steps.label).toBe("Batas langkah tercapai");
    expect(steps.retrySafe).toBe(true);
  });
});

describe("autoContinueAllowed", () => {
  it("allows up to `max` stops in a row after the user's real request", () => {
    const messages = [user("buat laporan"), bot(LIMIT)];
    expect(autoContinueAllowed(messages[1]!.id, messages, 3)).toBe(true);
    const chain = [...messages, user("lanjut"), bot(LIMIT), user("Lanjut "), bot(LIMIT)];
    expect(autoContinueAllowed(chain[5]!.id, chain, 3)).toBe(true);
    const longer = [...chain, user("lanjut"), bot(LIMIT)];
    expect(autoContinueAllowed(longer[7]!.id, longer, 3)).toBe(false);
  });

  it("resets the count after a new real request", () => {
    const messages = [user("a"), bot(LIMIT), user("lanjut"), bot(LIMIT), user("lanjut"), bot(LIMIT), user("tugas baru"), bot(LIMIT)];
    expect(autoContinueAllowed(messages[7]!.id, messages, 1)).toBe(true);
  });

  it("never fires when disabled, for older notices, or for unknown ids", () => {
    const messages = [user("a"), bot(LIMIT), user("lanjut"), bot("hasil")];
    expect(autoContinueAllowed(messages[1]!.id, messages, 3)).toBe(false);
    const latest = [user("a"), bot(LIMIT)];
    expect(autoContinueAllowed(latest[1]!.id, latest, 0)).toBe(false);
    expect(autoContinueAllowed("missing", latest, 3)).toBe(false);
  });
});
