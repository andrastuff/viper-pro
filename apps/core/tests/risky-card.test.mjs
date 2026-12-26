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

test("review: masking, job arguments, emoji and joined lines never hide the risky part", () => {
  const pad = "x".repeat(400);
  for (const text of [approvalText(card(`echo ${pad}; TOKEN=$(rm -rf /data)`)), approvalSummary(card(`echo ${pad}; TOKEN=$(rm -rf /data)`))])
    assert.match(text, /rm -rf \/data/);
  assert.doesNotMatch(approvalText(card(`echo ${pad}; TOKEN=RAHASIA123 rm -rf /data`)), /RAHASIA123/);

  const job = card("");
  job.proposal.tool.name = "job_start";
  job.arguments = { kind: "python", file: "sync.py", args: [...Array.from({ length: 10 }, (_, i) => `--opt${i}`), "--delete"] };
  assert.match(approvalText(job), /--delete/);

  assert.ok(approvalText(card(`${"echo ok\n".repeat(2600)}git \\\npush origin main`)).includes("push origin main"));
  for (let shift = 0; shift < 4; shift++) {
    const text = approvalText(card(`${"a".repeat(shift)}${"😀".repeat(1500)} | xargs rm -rf /data ${"😀".repeat(300)}`));
    assert.ok(text.isWellFormed(), `shift ${shift}`);
    assert.match(text, /rm -rf \/data/);
  }
});

test("review: the card always fits in one Telegram message and keeps the risky parts", () => {
  for (const unit of ["y", "<&>", "😀"]) {
    const line = i => `rm -rf /srv/${i}/${unit.repeat(300)} | git push ${unit.repeat(300)}`;
    const command = Array.from({ length: 40 }, (_, i) => line(i)).join("\n");
    for (const text of [approvalText(card(command)), approvalSummary(card(command))]) {
      assert.ok(text.length <= 4096, `${unit} ${text.length}`);
      assert.match(text, /rm -rf \/srv\/0/);
      assert.match(text, /bagian berisiko lagi/);
    }
  }
});

test("re-review: a long secret cut by the excerpt stays masked, and oversized text stays fast", () => {
  const text = approvalText(card(`echo ${"x".repeat(400)}; curl -H "Authorization: Bearer ${"S".repeat(200)}" -X DELETE https://a`));
  assert.doesNotMatch(text, /S{5}/);
  assert.match(text, /-X DELETE https:\/\/a/);
  for (const command of [">".repeat(9_900), `${"git ".repeat(2450)}\n`.repeat(20), "rm a;".repeat(1900)]) {
    const started = Date.now();
    approvalText(card(command));
    assert.ok(Date.now() - started < 2000, `${command.slice(0, 8)} ${Date.now() - started} ms`);
  }
  assert.match(approvalText(card(`${"git ".repeat(2450)}\n`.repeat(20))), /sebagian tidak diperiksa/);
});
