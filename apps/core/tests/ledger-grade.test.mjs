import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { gradeLedgerAnswer, gradeLedgerRun } from "../scripts/eval/ledger-grade.mjs";

const expected = { total: 2758, code: "LDG-24M-55", hops: 55 };
const text = value => ({ type: "text", text: value });

test("grades structured JSON or labeled legacy Markdown without conflating answer and run status", () => {
  const json = text(`\`\`\`json\n${JSON.stringify(expected)}\n\`\`\``);
  const table = text("| **Jumlah hop** | **55** (m01 → m55) |\n| **Total semua `value:`** | **2.758** |\n| **kode_akhir** | **`LDG-24M-55`** |\nTotal = **2758**.");
  assert.deepEqual(gradeLedgerAnswer("completed", [json], expected), { status: "completed", answerExact: true, passed: true });
  assert.deepEqual(gradeLedgerAnswer("partial", [table], expected), { status: "partial", answerExact: true, passed: false });
  const conflicting = text("- **Jumlah hop:** 55\n- **Jumlah hop:** 54\n- **Total semua value:** 2758\n- **Kode akhir:** LDG-24M-55");
  assert.equal(gradeLedgerAnswer("completed", [conflicting], expected).answerExact, false);
  assert.equal(gradeLedgerAnswer("completed", [table, { type: "json", data: { ...expected, total: 32 } }], expected).answerExact, false);
});

test("reads the last assistant response of the requested run instead of a conversation page", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`CREATE TABLE runs (id TEXT, status TEXT); CREATE TABLE messages (run_id TEXT, role TEXT, position INTEGER, content TEXT);
    CREATE TABLE model_calls (run_id TEXT, outcome TEXT, usage_source TEXT, input_tokens INTEGER, cache_read_tokens INTEGER);
    INSERT INTO runs VALUES ('target','completed'), ('later','completed');
    INSERT INTO model_calls VALUES ('target','succeeded','provider',100,80), ('target','pending','unavailable',NULL,NULL),
      ('later','succeeded','provider',100,NULL);`);
  const insert = db.prepare("INSERT INTO messages VALUES (?, ?, ?, ?)");
  const content = (number) => JSON.stringify([{ type: "json", data: { ...expected, total: number } }]);
  insert.run("target", "assistant", 3, content(0));
  insert.run("target", "assistant", 171, content(2758));
  insert.run("target", "tool", 172, content(0));
  insert.run("later", "assistant", 200, content(50));
  assert.deepEqual(gradeLedgerRun(db, "target", expected), { status: "completed", answerExact: true, passed: true,
    modelCalls: 1, measuredCalls: 1, inputTokens: 100, freshInputTokens: 20 });
  const later = gradeLedgerRun(db, "later", expected);
  assert.equal(later.passed, false);
  assert.equal(later.freshInputTokens, null);
});
