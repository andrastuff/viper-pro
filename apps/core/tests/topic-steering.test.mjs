import assert from "node:assert/strict";
import test from "node:test";
import { selectTopics } from "../src/runtime/instructions-v2.ts";
import { applySmartContext } from "../src/runtime/smart-context.ts";

test("topic triggers distinguish relevant Indonesian and English phrases from unrelated words", () => {
  const sub = { enabled: true, followParentModel: false };
  const samples = [
    ["python", ["jalankan python", "analisis data csv", "buat script python", "jalankan skrip ini"], ["kerjakan proyek TypeScript", "refactor kode JavaScript"]],
    ["browsing", ["buka browser dan website ini", "buka url ini", "cari di internet", "web search berita", "ambil screenshot", "login ke situs web", "otomatisasi desktop klik tombol", "buka aplikasi desktop"], ["curly braces", "search fungsi formatPrice", "buat aplikasi TypeScript", "kenapa RAM laptop tinggi sekali", "perbaiki bug login di auth.ts"]],
    ["code", ["perbaiki bug login", "ubah kode TypeScript", "refactor file src/money.ts", "jalankan typecheck dan test"], ["optimisasi profile perusahaan", "halo apa kabar"]],
    ["memory", ["ingat keputusan ini", "catat ke memori proyek", "project memory arsitektur", "memory proyek viper"], ["cek memory usage dan RAM", "optimisasi memory cache", "perbaiki memory leak"]],
    ["process", ["komputer hang", "the process is not responding", "laptop terasa berat", "laptopnya berat", "berat sekali laptop saya", "memory usage tinggi"], ["change this code", "berat badan saya"]],
    ["jobs", ["jalankan proses lama", "run in background", "pantau progresnya"], ["selama satu minggu", "pengalaman kerja"]],
    ["workspace", ["anggota tim", "shared workspace", "kolaborasi tim"], ["optimisasi token", "estimasi biaya"]],
    ["media", ["buat gambar 3d", "render 3D model", "buat laporan PDF", "kirim file .mp4 nya"], ["hash 3da9f", "ab3d9c"]],
    ["continue", ["lanjut", "lanjutkan tugas kemarin", "baca riwayat obrolan"], ["halo apa kabar", "perbaiki bug TypeScript"]],
    ["skills", ["daftar skill yang tersedia", "buat toolmaker otomasi", "reload mcp plugin"], ["perbaiki bug TypeScript"]],
    ["procedures", ["pakai resep seperti sebelumnya", "simpan prosedur kerja"], ["ubah fungsi formatPrice"]],
    ["evolution", ["jalankan self-improvement evolution", "upgrade viper dan perbaiki dirimu"], ["perbaiki bug TypeScript"]],
    ["service", ["restart viper dan cek .env", "cek status viper service"], ["kerjakan proyek TypeScript"]],
    ["database", ["query tabel di postgres", "cek schema sql database"], ["perbaiki bug TypeScript"]],
    ["sandbox", ["jalankan di docker sandbox", "cek isolasi container"], ["perbaiki bug TypeScript"]],
    ["email", ["kirim laporan lewat email smtp"], ["kerjakan kode TS"]],
    ["telegram", ["cek status bot telegram", "izinkan user id 12345"], ["kode robot parser", "kerjakan proyek TypeScript"]],
    ["subagents", ["audit semua file paralel dengan sub-agent", "refactor besar seluruh repo"], ["perbaiki satu fungsi di money.ts"]],
  ];
  for (const [topic, positive, negative] of samples) {
    for (const text of positive) assert.ok(selectTopics({ userText: [text], subAgents: sub }).some(item => item.id === topic), `${topic} should match: ${text}`);
    for (const text of negative) assert.ok(!selectTopics({ userText: [text], subAgents: sub }).some(item => item.id === topic), `${topic} should NOT match: ${text}`);
  }
});

function step(index, name, args, output = '{"ok":true}') {
  return [{ id: `a${index}`, role: "assistant", content: [], toolCalls: [{ id: `c${index}`, name, arguments: args }] },
    { id: `t${index}`, role: "tool", toolCallId: `c${index}`, outcome: "success", content: [{ type: "text", text: output }] }];
}
const edit = (index, file) => step(index, "os_file_edit", { path: file, target: "old", replacement: "new" });
const notes = (messages, marker) => applySmartContext(messages).messages.filter(message =>
  message.role === "tool" && message.content.some(block => block.type === "text" && block.text.includes(marker)));

test("verification reminder fires once per dirty episode during consecutive edits and restart after a passing check", () => {
  const first = [ { id: "u", role: "user", content: [{ type: "text", text: "fix" }] } ];
  for (let i = 1; i <= 8; i++) first.push(...edit(i, `src/f${i}.ts`));
  assert.deepEqual(notes(first, "[VERIFICATION PENDING]").map(message => message.id), ["t1"]);
  assert.deepEqual(notes(first, "[DIRTY-FILE GUARD]").map(message => message.id), ["t4"]);
  const extended = [...first, ...step(9, "os_project_check", {}, '{"ok":true}'), ...edit(10, "src/new.ts")];
  assert.deepEqual(notes(extended, "[VERIFICATION PENDING]").map(message => message.id), ["t1", "t10"]);
  const prefix = applySmartContext(first).messages;
  assert.deepEqual(applySmartContext(extended).messages.slice(0, prefix.length), prefix);
});

test("pytest activates python topic and core/shell guidance steers away from blocked shell and revision collisions", async () => {
  const { CORE_PROMPT } = await import("../src/runtime/instructions-v2.ts");
  const { OS_TOOLS_DEFINITIONS } = await import("../src/tools/os/index.ts");
  assert.ok(selectTopics({ userText: ["run pytest test_task.py -v"] }).some(t => t.id === "python"));
  assert.match(CORE_PROMPT, /os_directory_list/);
  assert.match(CORE_PROMPT, /Get-ChildItem -Recurse/);
  assert.match(CORE_PROMPT, /progress_read/);
  const shellDef = OS_TOOLS_DEFINITIONS.find(t => t.name === "os_shell_exec");
  assert.match(shellDef.description, /os_directory_list/);
  assert.match(shellDef.description, /python_execute/);
});
