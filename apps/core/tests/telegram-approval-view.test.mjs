import assert from "node:assert/strict";
import test from "node:test";
import { approvalView, toolKey } from "../src/channels/telegram/approval-view.ts";
import { approvalText, approvalSummary } from "../src/channels/telegram/format.ts";

const card = (name, args) => ({ approvalId: "a", revision: 1, status: "pending", expiresAt: Date.UTC(2026, 11, 13, 7, 20), arguments: args,
  proposal: { runId: "r", toolCallId: "t", tool: { name, serverId: "server-os", connectionId: "conn-os-u" } } });

test("tool names are normalized with or without the server prefix", () => {
  assert.equal(toolKey("os__os_shell_exec"), "shell_exec");
  assert.equal(toolKey("os_file_write"), "file_write");
  assert.equal(toolKey("extgmail_search"), "extgmail_search");
});

test("a shell approval reads as a command block with its folder and expiry, without JSON", () => {
  const text = approvalText(card("os__os_shell_exec", { command: "echo viper-approval-test && date", cwd: "/etc/viper/src", timeoutMs: 5000 }));
  assert.equal(text, [
    "🔐 Izin diperlukan",
    "💻 Jalankan perintah",
    "   echo viper-approval-test && date",
    "📁 di /etc/viper/src",
    "• timeoutMs: 5000",
    "⏱ Berlaku sampai 14.20",
    "(os__os_shell_exec)",
  ].join("\n"));
});

test("file writes show the path and size instead of the whole content; edits count changes", () => {
  const write = approvalView("os__os_file_write", { path: "src/a.ts", content: "a\nb\nc", overwrite: true }).lines.join("\n");
  assert.match(write, /^📝 Tulis file\n📄 src\/a\.ts\nisi: 3 baris\n⚠️ menimpa file yang ada\n\(os__os_file_write\)$/);
  const edit = approvalView("os_file_edit", { path: "b.ts", edits: [{}, {}] }).lines.join("\n");
  assert.match(edit, /✏️ Ubah file\n📄 b\.ts\n2 perubahan teks/);
});

test("unknown tools fall back to name: value lines with secrets masked and multi-line text kept short", () => {
  const summary = approvalSummary(card("ext_crm_update", { id: 7, apiKey: "sk-live", note: "baris1\nbaris2", tags: ["x", "y"], meta: { token: "t", ok: true } }));
  assert.ok(!summary.includes("sk-live") && !summary.includes("\"t\""), summary);
  assert.match(summary, /^🔧 ext crm update\n• id: 7\n• apiKey: \*\*\*\n• note: baris1 ⏎ baris2\n• tags: \[x, y\]\n• meta: \{ token: \*\*\*, ok: true \}\n\(ext_crm_update\)$/);
});

test("long commands are cut to a few lines", () => {
  const lines = approvalView("os_shell_exec", { command: Array.from({ length: 20 }, (_, i) => `step ${i}`).join("\n") }).lines.join("\n");
  assert.match(lines, /… \(\+12 baris\)/);
});
