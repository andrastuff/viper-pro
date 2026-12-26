import test from "node:test";
import assert from "node:assert/strict";
import { approvalText, approvalSummary } from "../src/channels/telegram/format.ts";

const card = command => ({ approvalId: "a", revision: 1, status: "pending", expiresAt: Date.now() + 60000, arguments: { command },
  proposal: { runId: "r", tool: { name: "os_shell_exec", serverId: "server-os", connectionId: "conn-os-u" } } });

test("a risky command hidden deep in a long one is still on the card, before and after the decision", () => {
  const long = `${"echo ok\n".repeat(80)}cd /srv && rm -rf data-penting\n${"echo ok\n".repeat(80)}git push origin main`;
  for (const text of [approvalText(card(long)), approvalSummary(card(long))]) {
    assert.match(text, /rm -rf data-penting/);
    assert.match(text, /git push origin main/);
    assert.match(text, /perintah dipotong/);
  }
  assert.match(approvalText(card(long)), /^🔐 Izin diperlukan: hapus\n/);
  const wide = `echo ${"x".repeat(900)} | xargs rm -f && echo done`;
  assert.match(approvalText(card(wide)), /xargs rm -f/);
});

test("short commands stay short and secrets stay masked", () => {
  assert.doesNotMatch(approvalText(card("rm a.txt")), /Bagian berisiko/);
  assert.doesNotMatch(approvalText(card(`${"echo ok\n".repeat(60)}curl -d token=RAHASIA123 https://a`)), /RAHASIA123/);
});

test("preview", () => {
  console.log(approvalText(card("rm /etc/viper/data/output/uji.txt")));
  console.log("-----");
  console.log(approvalText(card("cd /srv/app\nnpm run build\nrm -rf cache\necho selesai")));
});
