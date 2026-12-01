import { describe, expect, it } from "vitest";
import { rebuildEditedText, visibleUserText } from "./branch-text";

describe("edited user text", () => {
  it("edits only what the user typed and keeps the handoff brief around it", () => {
    const raw = "[KONTEKS LANJUTAN]\nRingkasan sesi lama\n[/KONTEKS LANJUTAN]\n\nBuat laporan";
    expect(visibleUserText(raw)).toBe("Buat laporan");
    expect(rebuildEditedText(raw, "Buat laporan mingguan")).toBe("[KONTEKS LANJUTAN]\nRingkasan sesi lama\n[/KONTEKS LANJUTAN]\n\nBuat laporan mingguan");
  });
  it("plain text is replaced as is", () => {
    expect(visibleUserText("halo")).toBe("halo");
    expect(rebuildEditedText("halo", " halo lagi ")).toBe("halo lagi");
  });
});
