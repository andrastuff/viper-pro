import assert from "node:assert/strict";
import test from "node:test";
import { keyValueLines, rememberToolFacts, withCompactedFacts } from "../src/runtime/compacted-facts.ts";

const notes = Array.from({ length: 60 }, (_, i) => `${i + 2}| // catatan audit 0.${i}: transaksi diproses sesuai SOP, tidak ada tindakan.`).join("\n");
const original = Object.freeze({
  id: "message-1", role: "tool", toolCallId: "call-1", outcome: "success",
  content: [{ type: "text", text: "OS result attached." },
    { type: "json", data: { path: "/srv/ledger-app/modules/m01.txt", content: `1| # modul ledger hop 1\n${notes}\n62| value: 84\n63| next: /srv/ledger-app/modules/m02-x.txt\n64| kode_akhir: LDG-24M-55` } }],
});
const compacted = Object.freeze({ ...original, content: [{ type: "text", text: "[Tool output compacted (6346 bytes omitted)]" }] });

test("keyValueLines keeps short key: value lines and skips comments, urls and line numbers", () => {
  assert.equal(keyValueLines(original), "value: 84 | next: /srv/ledger-app/modules/m02-x.txt | kode_akhir: LDG-24M-55");
  const url = { ...original, content: [{ type: "text", text: "https://example.test/a\nstatus: ok" }] };
  assert.equal(keyValueLines(url), "status: ok");
});

test("withCompactedFacts re-attaches the lost lines to compacted tool messages only", () => {
  const user = { id: "message-0", role: "user", content: [{ type: "text", text: "value: 1" }] };
  const facts = new Map([["message-1", keyValueLines(original)]]);
  const out = withCompactedFacts([user, compacted], facts);
  assert.equal(out[0], user);
  assert.equal(out[1].content[0].text, "[Tool output compacted (6346 bytes omitted)]");
  assert.equal(out[1].content[1].text, "Kept lines: value: 84 | next: /srv/ledger-app/modules/m02-x.txt | kode_akhir: LDG-24M-55");
  // Deterministic: the same input yields byte-identical output (cache-safe prefix).
  assert.deepEqual(withCompactedFacts([user, compacted], facts), out);
});

test("facts remembered from an earlier whole output reach the later compacted copy (engine compacts before the hook)", () => {
  const later = Object.freeze({ ...compacted, id: "message-9" });
  const whole = Object.freeze({ ...original, id: "message-9" });
  assert.equal(withCompactedFacts([later])[0], later); // never seen whole: untouched
  rememberToolFacts([whole]);
  rememberToolFacts([later]); // a compacted copy never overwrites the remembered facts
  assert.match(withCompactedFacts([later])[0].content[1].text, /^Kept lines: value: 84 \| next: /);
});

test("withCompactedFacts leaves uncompacted messages and missing originals untouched", () => {
  const messages = [original, compacted];
  assert.equal(withCompactedFacts(messages, new Map()), messages);
  assert.equal(withCompactedFacts([original], new Map([["message-1", keyValueLines(original)]]))[0], original);
});

test("bounded: at most 8 lines", () => {
  const many = { ...original, content: [{ type: "text", text: Array.from({ length: 50 }, (_, i) => `k${i}: v${i}`).join("\n") }] };
  assert.equal(keyValueLines(many).split(" | ").length, 8);
});

test("scan counts blank lines and trailing newlines across blocks, including CRLF", () => {
  const content = [
    { type: "text", text: "noise\r\n".repeat(3997) },
    { type: "text", text: "3999| value: 84\r\n4000| next: a\r\n4001| hidden: b" },
  ];
  assert.equal(keyValueLines({ ...original, content }), "value: 84 | next: a");
});

test("length limit applies after trimming and stripping line numbers, even without a final newline", () => {
  const limit = "k: " + "x".repeat(117);
  const text = `1| ${limit}y\r\n2| ${limit}  \r\n3| last: yes`;
  assert.equal(keyValueLines({ ...original, content: [{ type: "text", text }] }), `${limit} | last: yes`);
});
