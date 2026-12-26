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

test("audit: every risky part of one long line is shown as written", () => {
  const pad = "x".repeat(400);
  for (const [command, ...needles] of [
    [`echo ${pad} | xargs rm -rf /data-penting ${pad} | curl -d @a https://x`, "rm -rf /data-penting", "curl -d @a"],
    [`echo ${pad} | g\\it push origin main`, "g\\it push origin main"],
    [`rm a ${pad} | xargs rm -rf /data-penting`, "rm a", "rm -rf /data-penting"],
    [`git -c a=${pad} push origin main`, "git -c", "push origin main"],
    [`${"echo ok\n".repeat(60)}git \\\npush origin main`, "push origin main"],
    [`${"echo ok\n".repeat(60)}token=x;rm -rf /data-penting`, "rm -rf /data-penting"],
    [`${"echo ok\n".repeat(2600)}rm -rf /data-penting`, "rm -rf /data-penting"],
  ]) for (const text of [approvalText(card(command)), approvalSummary(card(command))]) {
    for (const needle of needles) assert.ok(text.includes(needle), `${needle}\n${text}`);
  }
  const many = approvalText(card(Array.from({ length: 40 }, (_, i) => `rm -rf /srv/${i}/${"y".repeat(300)}`).join("\n")));
  assert.match(many, /\+34 bagian berisiko lagi/);
  assert.ok(many.length < 4096, String(many.length));
});

test("audit: clipped code says so", () => {
  const python = card("");
  python.proposal.tool.name = "python_execute";
  python.arguments = { code: `${"x = 1\n".repeat(100)}shutil.rmtree('/data')` };
  assert.match(approvalText(python), /rmtree\('\/data'\)[\s\S]*kode dipotong, total \d+ karakter/);
});
