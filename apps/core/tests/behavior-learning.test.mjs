import test from "node:test";
import assert from "node:assert/strict";
import { behaviorCandidates, behaviorHintLine, cleanUserMessage, detectLanguage } from "../src/learning/behavior.ts";
import { buildProactiveContext } from "../src/runtime/proactive-context.ts";
import { cachedBehaviorReport, invalidateBehaviorCache } from "../src/learning/behavior-source.ts";
import { learningCandidates, skillPatchCandidates } from "../src/learning/candidates.ts";

const ctx = "<viper_run_context>\nInstruksi sistem Viper untuk run ini (bukan pesan pengguna): the and is what\n</viper_run_context>";
let t = 0;
const msg = (conversationId, text) => ({ conversationId, at: ++t, text });

// Real messages from the user's 2026-11-27 sessions, spread over three conversations.
const real = [
  msg("c1", "gas lanjut"), msg("c1", "apalagi ?"), msg("c1", "nice commit dan push"),
  msg("c1", "apakah benar2 stabil, bebas bug dan berfungsi/bermanfaat bagi viper? audit dan simpulkan"),
  msg("c1", "silahkan restart dan uji"),
  msg("c1", "masih error setelah restart\n\n[File lampiran tersimpan di workspace: input/image_1795766402161.png]"),
  msg("c2", `${ctx}gas lanjut`), msg("c2", "error lagi\n\n[File lampiran tersimpan di workspace: input/image_1795766476914.png]"),
  msg("c2", "gas coba"), msg("c2", "audit kembali dan test apa yang bisa. restart jika perlu. setelah itu push"),
  msg("c2", "untuk alert ini bisakah ketika saya abaikan auto hilang\n\n[File lampiran tersimpan di workspace: input/image_1.png]"),
  msg("c3", `${ctx}gas kerjakan kecuali Isolasi Sandbox Nyata`), msg("c3", "kerjakan dan pastikan berhasil/bermanfaat"),
  msg("c3", "berarti untuk performa sudah oke ?"), msg("c3", "apakah ada saran fitur ? apakah viper sudah mengenali behavior user"),
  msg("c3", "lanjut"), msg("c3", "saya sudah ganti\n\nlanjut"),
  msg("c3", "[Lanjutan terjadwal — catatan yang ditulis Viper sendiri] restart push commit test"),
];

test("cleanUserMessage drops Viper-injected context and self-authored follow-ups, counts attachments", () => {
  assert.equal(cleanUserMessage(msg("c", `${ctx}gas lanjut`)).text, "gas lanjut");
  assert.equal(cleanUserMessage(msg("c", "[Lanjutan terjadwal — x] restart")), null);
  const shot = cleanUserMessage(msg("c", "error lagi\n\n[File lampiran tersimpan di workspace: input/image_9.png]"));
  assert.deepEqual([shot.text, shot.attachments], ["error lagi", 1]);
  assert.equal(detectLanguage("apakah ada saran fitur untuk viper"), "id");
  assert.equal(detectLanguage("what is the best way to do this"), "en");
});

test("detects this user's real habits from repeated evidence across conversations", () => {
  const report = behaviorCandidates(real);
  const ids = report.candidates.map(c => c.id);
  assert.equal(report.analysedMessages, 17, "the self-authored follow-up is excluded");
  assert.equal(report.analysedConversations, 3);
  for (const id of ["language-indonesian", "go-ahead-short-replies", "verify-with-evidence", "restart-and-live-test", "screenshot-bug-reports"]) {
    assert.ok(ids.includes(id), `expected ${id} in ${ids.join(",")}`);
  }
  // Only two commit/push requests in this sample: below the 3-message threshold, so not (yet) a habit.
  assert.ok(!ids.includes("commit-and-push"));
  const more = behaviorCandidates([...real, msg("c3", "oke commit dan push")]);
  assert.ok(more.candidates.some(c => c.id === "commit-and-push"), "a third request across conversations makes it a habit");
  const goAhead = report.candidates.find(c => c.id === "go-ahead-short-replies");
  assert.ok(goAhead.messages >= 4 && goAhead.conversations === 3 && goAhead.confidence === "high");
  assert.ok(goAhead.text.length <= 1024 && goAhead.reason.length <= 512, "fits viper_memory_suggest limits");
  // Injected run context never leaks into examples.
  assert.ok(report.candidates.every(c => c.examples.every(e => !e.includes("viper_run_context"))));
});

test("one-off requests do not become habits", () => {
  const report = behaviorCandidates([msg("a", "tolong commit"), msg("a", "gas"), msg("b", "apa kabar"), msg("b", "restart dong")]);
  assert.deepEqual(report.candidates.map(c => c.id), []);
});

test("habits already covered by a saved preference are flagged and drop out of the hint", () => {
  const saved = ["Selalu jawab dalam Bahasa Indonesia", "Setelah selesai langsung commit dan push",
    "gas berarti lanjut", "Selalu test dulu", "restart lalu uji", "cek screenshot dulu"];
  const report = behaviorCandidates(real, saved);
  assert.ok(report.candidates.every(c => c.alreadySaved));
  assert.equal(behaviorHintLine(report), undefined);
  const open = behaviorHintLine(behaviorCandidates(real));
  assert.match(open, /\[preferensi\] \d kebiasaan berulang belum tersimpan/);
  assert.match(open, /behavior_learning_candidates/);
});

test("proactive hint appears on the first turn or when preferences are discussed, not every turn", async () => {
  const report = behaviorCandidates(real);
  let reads = 0;
  const sources = { readBehavior: async () => { reads += 1; return report; } };
  const scope = { actorId: "a", appId: "viper-pro" };
  const user = text => ({ role: "user", content: [{ type: "text", text }] });
  const first = await buildProactiveContext(sources, scope, [user("tolong cek performa server")]);
  assert.match(first, /\[preferensi\]/);
  const later = await buildProactiveContext(sources, scope, [user("halo"), user("tolong cek performa server")]);
  assert.equal(later, undefined);
  const asked = await buildProactiveContext(sources, scope, [user("halo"), user("apa kebiasaan saya yang kamu pelajari?")]);
  assert.match(asked, /\[preferensi\]/);
  assert.equal(reads, 2);
});

test("cachedBehaviorReport queries the database at most once per 30 minutes per user", async () => {
  invalidateBehaviorCache();
  let queries = 0;
  const db = { query: async sql => { queries += 1; return { rows: sql.includes("memory_notes") ? [] : [] }; } };
  const scope = { actorId: "cache-user", appId: "viper-pro" };
  await cachedBehaviorReport(db, scope, 1_000);
  await cachedBehaviorReport(db, scope, 1_000 + 60_000);
  assert.equal(queries, 2, "messages + saved notes, once");
  await cachedBehaviorReport(db, scope, 1_000 + 31 * 60_000);
  assert.equal(queries, 4);
  invalidateBehaviorCache();
});

test("skillPatchCandidates surfaces tools with repeated recovered failures or high failure rate", () => {
  const rows = [
    { runId: "r1", tool: "os__skill_execute", status: "failed", seq: 1 },
    { runId: "r1", tool: "os__skill_execute", status: "succeeded", seq: 2 },
    { runId: "r2", tool: "os__skill_execute", status: "failed", seq: 1 },
    { runId: "r2", tool: "os__skill_execute", status: "succeeded", seq: 2 },
    { runId: "r3", tool: "os__skill_execute", status: "succeeded", seq: 1 },
    { runId: "r4", tool: "os__os_file_read", status: "succeeded", seq: 1 },
  ];
  const patches = skillPatchCandidates(rows);
  assert.equal(patches.length, 1);
  assert.equal(patches[0].tool, "os__skill_execute");
  assert.equal(patches[0].recoveredRuns, 2);
  const report = learningCandidates(rows, 14);
  assert.equal(report.skillPatchCandidates.length, 1);
  assert.match(report.skillPatchCandidates[0].action, /skill_patch/);
});
