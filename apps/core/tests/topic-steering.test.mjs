import assert from "node:assert/strict";
import test from "node:test";
import { selectTopics } from "../src/runtime/instructions-v2.ts";
import { applySmartContext } from "../src/runtime/smart-context.ts";

test("topic triggers distinguish relevant Indonesian and English phrases from unrelated words", () => {
  const samples = [
    ["process", ["komputer hang", "the process is not responding", "laptop terasa berat", "laptopnya berat", "berat sekali laptop saya"], ["change this code", "berat badan saya"]],
    ["jobs", ["jalankan proses lama", "run in background", "pantau progresnya"], ["selama satu minggu", "pengalaman kerja"]],
    ["workspace", ["anggota tim", "shared workspace", "kolaborasi tim"], ["optimisasi token", "estimasi biaya"]],
    ["media", ["buat gambar 3d", "render 3D model", "buat laporan PDF"], ["hash 3da9f", "ab3d9c"]],
  ];
  for (const [topic, positive, negative] of samples) {
    for (const text of positive) assert.ok(selectTopics({ userText: [text] }).some(item => item.id === topic), `${topic}: ${text}`);
    for (const text of negative) assert.ok(!selectTopics({ userText: [text] }).some(item => item.id === topic), `${topic}: ${text}`);
  }
});

function step(index, name, args, output = '{"ok":true}') {
  return [{ id: `a${index}`, role: "assistant", content: [], toolCalls: [{ id: `c${index}`, name, arguments: args }] },
    { id: `t${index}`, role: "tool", toolCallId: `c${index}`, outcome: "success", content: [{ type: "text", text: output }] }];
}
const edit = (index, file) => step(index, "os_file_edit", { path: file, target: "old", replacement: "new" });
const notes = (messages, marker) => applySmartContext(messages).messages.filter(message =>
  message.role === "tool" && message.content.some(block => block.type === "text" && block.text.includes(marker)));

test("verification reminders are periodic during consecutive edits and restart after a passing check", () => {
  const first = [ { id: "u", role: "user", content: [{ type: "text", text: "fix" }] } ];
  for (let i = 1; i <= 8; i++) first.push(...edit(i, `src/f${i}.ts`));
  assert.deepEqual(notes(first, "[VERIFIKASI TERTUNDA]").map(message => message.id), ["t1"]);
  assert.deepEqual(notes(first, "[DIRTY-FILE GUARD]").map(message => message.id), ["t4", "t7"]);
  const extended = [...first, ...step(9, "os_project_check", {}, '{"ok":true}'), ...edit(10, "src/new.ts")];
  assert.deepEqual(notes(extended, "[VERIFIKASI TERTUNDA]").map(message => message.id), ["t1", "t10"]);
  const prefix = applySmartContext(first).messages;
  assert.deepEqual(applySmartContext(extended).messages.slice(0, prefix.length), prefix);
});
