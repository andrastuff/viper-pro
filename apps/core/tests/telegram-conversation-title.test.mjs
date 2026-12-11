import assert from "node:assert/strict";
import test from "node:test";
import { telegramConversationTitle } from "../src/channels/telegram/start-run.ts";

test("judul percakapan Telegram memuat cuplikan pesan pertama", () => {
  assert.equal(telegramConversationTitle("  cek status\n  server  "), "Telegram · cek status server");
});

test("judul dipotong dan fallback ke Telegram bila kosong", () => {
  const title = telegramConversationTitle("x".repeat(200));
  assert.ok(title.startsWith("Telegram · "));
  assert.ok(title.length <= 72);
  assert.ok(title.endsWith("…"));
  assert.equal(telegramConversationTitle("   "), "Telegram");
});
