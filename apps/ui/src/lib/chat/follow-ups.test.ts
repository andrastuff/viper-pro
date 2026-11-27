import { describe, expect, it } from "vitest";
import { followUpSuggestions } from "./follow-ups";
import type { ChatMessage, ToolActivity } from "./types";

const message = (role: "user" | "assistant", text: string, extra: Partial<ChatMessage> = {}): ChatMessage =>
  ({ id: `${role}-${text.length}`, role, text, streaming: false, tools: [], createdAt: 0, ...extra });
const tool = (name: string, status: ToolActivity["status"] = "succeeded"): ToolActivity =>
  ({ id: name, name, title: name, status, arguments: {} } as ToolActivity);

const REPLY = `Yang bisa saya kerjakan:

1. **Ubah banner** di UI.
2. **Padatkan lebih awal** lewat .env.
3. **Tombol Padatkan sekarang** butuh perubahan engine.

Saya sarankan nomor 1 dan 2. Mau saya kerjakan nomor 1 sekarang?`;

describe("followUpSuggestions", () => {
  it("has nothing to offer for a new chat or once the user already replied", () => {
    expect(followUpSuggestions([])).toEqual([]);
    expect(followUpSuggestions([message("assistant", "Halo"), message("user", "ok")])).toEqual([]);
    expect(followUpSuggestions([message("user", "hi"), message("assistant", "Sedang menulis", { streaming: true })])).toEqual([]);
  });

  it("answers the recommendation and the closing question of the last reply", () => {
    const list = followUpSuggestions([message("user", "bisa compact?"), message("assistant", REPLY)]);
    expect(list[0]).toBe("Kerjakan nomor 1 dan 2");
    expect(list).toContain("Ya, kerjakan");
    expect(list).toContain("Kerjakan semuanya");
    expect(list.length).toBeLessThanOrEqual(5);
  });

  it("suggests committing after file edits and fixing after a failed tool", () => {
    const edited = followUpSuggestions([message("user", "ubah"), message("assistant", "Sudah saya ubah.", { tools: [tool("os_file_edit")] })]);
    expect(edited).toContain("Commit dan push perubahan ini");
    const failed = followUpSuggestions([message("user", "jalankan"), message("assistant", "Gagal.", { tools: [tool("os_shell_exec", "failed")] })]);
    expect(failed).toContain("Coba perbaiki error tadi");
  });

  it("follows the language of the reply, not only the interface", () => {
    const list = followUpSuggestions([message("user", "fix it"), message("assistant", "I can fix the bug with this change. Want me to apply it?")], "id");
    expect(list).toContain("Yes, go ahead");
    expect(list).not.toContain("Ya, kerjakan");
  });

  it("ignores numbers inside code blocks", () => {
    const list = followUpSuggestions([message("user", "x"), message("assistant", "Contoh:\n```\n1. a\n2. b\n```\nSelesai.")]);
    expect(list).not.toContain("Kerjakan semuanya");
  });
});
