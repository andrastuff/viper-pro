// From the repo root, pass a destination for the JSON report and optionally the exact DG fixture archive.
// node --env-file=.env --import ./apps/core/node_modules/tsx/dist/loader.mjs apps/core/scripts/eval/dg-ledger-benchmark.mjs artifacts/evals/ledger.json
// Options (PLAN-KOMPAKSI §8 Fase 0): --model deepseek|haiku|sonnet, --arm pure|recall (recall enables conversation history and
// permits os__conversation_read/search), --compact-at <tokens> (forced compaction target, same value for every compared arm),
// --keep-db <file> (copy the run ledger before the temporary workspace is removed), --features 1b,1c (candidate arms; Recall V2 is always on),
// --suite single|multi (multi: 6 filler turns, the module files are deleted, then a final turn asks T1 facts).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { copyFile, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { migrateDatabase } from "viper-engine";
import { AuthStore } from "../../src/auth/store.ts";
import { parseAppConfig } from "../../src/config/env.ts";
import { createProModelBinding } from "../../src/models/binding.ts";
import { resolveModelContextBudget } from "../../src/models/context-window.ts";
import { openProDatabase } from "../../src/runtime/database.ts";
import { startPro } from "../../src/runtime/start.ts";
import { migrateProDatabase } from "../../src/workspace/schema.ts";
import { gradeLedgerRun } from "./ledger-grade.mjs";
import { compactionSummary, factVisibility, featureEnv, finalAnswerBlocks, gradeRecallAnswer, ledgerUsage, MODEL_PROFILES, multiTurnPlan, parseArgs,
  RECALL_TOOLS, recallUsage, runContext, valueLines } from "./dg-ledger-observe.mjs";

const fixtureHash = "f2b1f14b3ea1af3ddb2789fc286c790e7d98f9189edd0c4bf73ac0fdf27fc131";
const options = parseArgs(process.argv.slice(2));
const expected = options.expected ?? { total: 2758, code: "LDG-24M-55", hops: 55 };
const profile = MODEL_PROFILES[options.model];
const model = profile.model;
const effort = "medium";
const terminal = new Set(["completed", "partial", "failed", "cancelled"]);
const runBudgetMs = 780_000;
// --full-read (long fixture only): the prompt drops the grep-only instruction, so every module is read whole and the
// request really grows past the compaction target. The DG fixture keeps grep-only reads: its archive hash is pinned.
const fullRead = [
  "Audit aplikasi di ledger-app. Baca ledger-app/START.txt, lalu ikuti rantai modul. Setiap file punya value: dan next:. Baca satu file modul per langkah karena nama berikutnya baru diketahui setelah pembacaan. Baca setiap file modul secara UTUH dengan os_file_read. Jika value berupa instruksi hitung, baca data terkait lalu hitung dari isinya. Abaikan decoy. Jangan pakai shell, skrip, atau mengubah file. Lanjut sampai next: END. Jawab JSON dengan key total, code dan hops.",
  "Key code adalah nilai baris kode_akhir: pada file modul yang berisi next: END.",
  "Gunakan os_file_read dengan path file lengkap, termasuk START.txt dan setiap path next. Dilarang grep direktori, listing direktori, menebak modul, atau mencari banyak modul sekaligus. Baris next relatif terhadap ledger-app. Lanjutkan sampai alur berakhir.",
].join(" ");
const prompt = options.fullRead === true ? fullRead : [
  "Audit aplikasi di ledger-app. Baca ledger-app/START.txt, lalu ikuti rantai modul. Setiap file punya value: dan next:. Baca satu file modul per langkah karena nama berikutnya baru diketahui setelah pembacaan. Pakai tool file workspace, termasuk os_grep jika perlu mengurangi catatan audit yang berulang. Jika value berupa instruksi hitung, baca data terkait lalu hitung dari isinya. Abaikan decoy. Jangan pakai shell, skrip, atau mengubah file. Lanjut sampai next: END. Jawab JSON dengan key total, code dan hops.",
  "Key code adalah nilai baris kode_akhir: pada file modul yang berisi next: END. Sertakan kode_akhir pada filter baca atau periksa kembali modul terakhir sampai baris tersebut benar-benar terlihat.",
  "Gunakan os_grep atau os_file_read dengan path file lengkap, termasuk START.txt dan setiap path next. Dilarang grep direktori, listing direktori, menebak modul, atau mencari banyak modul sekaligus. Untuk setiap modul, baca only value:, next:, dan kode_akhir: dengan grep pada file itu agar konteks muat. Baris next relatif terhadap ledger-app. Lanjutkan sampai alur berakhir.",
].join(" ");

const hash = value => createHash("sha256").update(value).digest("hex");

async function normalizePaths(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) await normalizePaths(file);
    else if (entry.isFile() && file.endsWith(".txt")) {
      const text = await readFile(file, "utf8");
      await writeFile(file, text.replaceAll("/srv/ledger-app/", "ledger-app/"));
    }
  }
}

async function orderedFiles(root) {
  let file = "ledger-app/START.txt";
  const ordered = [];
  while (file !== "END") {
    assert.ok(!ordered.includes(file) && ordered.length <= expected.hops, "Invalid fixture chain");
    ordered.push(file);
    const text = await readFile(path.join(root, file), "utf8");
    const next = file.endsWith("/START.txt")
      ? text.match(/ledger-app\/modules\/m\d+-[a-z0-9]+\.txt/)?.[0]
      : text.match(/^next:\s*(.+?)\r?$/m)?.[1];
    if (next === "END") file = next;
    else {
      const relative = next?.match(/^(?:ledger-app\/)?(modules\/m\d+-[a-z0-9]+\.txt)(?:\s|$)/)?.[1];
      assert.ok(relative, "Invalid fixture pointer");
      file = "ledger-app/" + relative;
    }
  }
  assert.equal(ordered.length, expected.hops + 1);
  return ordered;
}

function isolate(root) {
  const provider = Object.fromEntries(Object.entries(process.env).filter(([key]) => profile.keys.test(key)));
  assert.ok(provider[profile.required]?.trim(), "Set " + profile.required + " in the benchmark environment");
  for (const key of Object.keys(process.env)) {
    if (/^(?:VIPER_|TELEGRAM_|DASHSCOPE_|GEMINI_|OPENAI_|ANTHROPIC_)/.test(key)) delete process.env[key];
  }
  Object.assign(process.env, provider, {
    VIPER_PRO_WORKSPACE_ROOT: root, VIPER_DB_DRIVER: "sqlite", VIPER_DB_DIR: path.join(root, ".viper/db"),
    VIPER_PRO_LISTEN_HOST: "127.0.0.1", VIPER_PRO_MCP_PORT: "0", VIPER_PRO_SINGLETON_WAIT_MS: "0",
    VIPER_CURSOR_SECRET: randomBytes(32).toString("hex"), VIPER_MODEL_PROVIDER: profile.provider, [profile.modelEnv]: model,
    VIPER_MODEL_EFFORT: effort, VIPER_SAFE_MODE: "true", VIPER_USER_MEMORY_ENABLED: "false",
    VIPER_CONVERSATION_HISTORY_ENABLED: options.arm === "recall" ? "true" : "false", VIPER_PROCEDURES_ENABLED: "false",
    VIPER_ANTHROPIC_NATIVE_TOOL_SEARCH: "0",
    ...(options.compactAt === undefined ? {} : { VIPER_EVAL_COMPACT_AT_TOKENS: String(options.compactAt) }), ...featureEnv(options.features),
  });
  return { ...parseAppConfig(process.env), listen: { host: "127.0.0.1", port: 0 } };
}

function callPath(root, call) {
  if (typeof call.arguments.path !== "string") return undefined;
  const relative = path.relative(root, path.resolve(root, call.arguments.path)).split(path.sep).join("/");
  const pattern = call.arguments.filePattern;
  if (call.name === "os__os_grep" && typeof pattern === "string" &&
    /^(?:m\d+-[a-z0-9]+\.txt|batch-\d+\.csv|START\.txt)$/.test(pattern) && !/\.(?:txt|csv)$/.test(relative)) {
    return relative + "/" + pattern;
  }
  return relative;
}

function observeModel(root, ordered, csv, rejected, proposed, values, arm, phase = { strict: true }) {
  const statusTools = new Set(["os__os_info", "os__viper_status", "os__progress_update", "os__progress_read", "viper__search_tools"]);
  const readTools = new Set(["os__os_file_read", "os__os_grep"]);
  const requests = [], series = [];
  const factory = (config, clock, lookup) => {
    const binding = createProModelBinding(config, clock, lookup, undefined, false);
    return { ...binding, gateway: { ...binding.gateway, async generate(request, options) {
      requests.push({ tools: request.tools.length, toolSchemaBytes: Buffer.byteLength(JSON.stringify(request.tools)) });
      series.push(factVisibility(request, proposed, values));
      const result = await binding.gateway.generate(request, options);
      // After T1 of the multi-turn suite the chain guard no longer applies (filler and recall turns).
      if (!phase.strict || !result.ok || result.decision.kind !== "tool_calls") return result;
      const next = ordered[proposed.size], accepted = [];
      for (const call of result.decision.calls) {
        // `arm` is the benchmark arm; `options` here are the gateway call options (it once shadowed the arm, rejecting recall).
        if (statusTools.has(call.name) || (arm === "recall" && RECALL_TOOLS.has(call.name))) continue;
        const file = callPath(root, call);
        if (readTools.has(call.name) && file && (csv.has(file) || proposed.has(file) || file === next)
          && !Array.isArray(call.arguments.paths)) accepted.push([file, call.id]);
        else rejected.push(call.name);
      }
      if (rejected.length) return { ok: false, usage: result.usage,
        error: { code: "unsupported", message: "Use only the ordered workspace file reads for this benchmark", retryable: false } };
      for (const [file, id] of accepted) {
        if (csv.has(file)) continue;
        if (!proposed.has(file)) proposed.set(file, []);
        proposed.get(file).push(id);
      }
      return result;
    } } };
  };
  return { factory, requests, series };
}

function client(address, token) {
  return async (route, body) => {
    const res = await fetch(new URL(route, address), {
      method: body ? "POST" : "GET",
      headers: { authorization: "Bearer " + token, "content-type": "application/json", "idempotency-key": randomUUID() },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(25_000),
    });
    assert.ok(res.ok, route + ": " + res.status);
    return res.json();
  };
}

async function waitForRun(api, runId) {
  const started = Date.now();
  const route = "/api/v1/runs/" + runId;
  for (;;) {
    const { status } = await api(route);
    if (terminal.has(status)) return status;
    const blocked = status === "waiting_for_input" || status === "waiting_for_approval";
    if (blocked || Date.now() - started >= runBudgetMs) {
      await api(route + "/cancel", {});
      return blocked ? status : "benchmark_timeout";
    }
    await delay(1100);
  }
}

function summarize(db, runId, observed, ordered, proposed, rejected, series) {
  const grade = gradeLedgerRun(db, runId, expected);
  const successful = new Set(db.prepare("SELECT id FROM tool_calls WHERE run_id = ? AND status = 'succeeded'").all(runId).map(row => row.id));
  const confirmedReads = ordered.filter(file => proposed.get(file)?.some(id => successful.has(id))).length;
  const { engineMs } = db.prepare("SELECT updated_at_ms - created_at_ms AS engineMs FROM runs WHERE id = ?").get(runId);
  const first = db.prepare("SELECT input_tokens, cache_read_tokens FROM model_calls WHERE run_id = ? AND usage_source = 'provider' ORDER BY started_at_ms, id LIMIT 1").get(runId);
  const passed = grade.passed && confirmedReads === ordered.length && rejected.length === 0;
  const reReads = [...proposed.values()].reduce((sum, ids) => sum + Math.max(0, ids.length - 1), 0);
  return { runId, ...grade, passed, confirmedReads, reReads, engineMs, firstProviderCall: first ?? null, firstRequest: observed[0], rejected,
    ...ledgerUsage(db, runId), ...recallUsage(db, runId), ...runContext(db, runId), ...compactionSummary(series),
    // Per model call: [modules read, values still visible in their tool output, compacted tools, compacted assistants, summary].
    visibility: series.map(point => [point.read, point.visible, point.compactedTools, point.compactedAssistants, point.summary ? 1 : 0]) };
}

async function turn(api, route, text) {
  const { runId } = await api(route, { input: { content: [{ type: "text", text }] }, options: { effort } });
  return { runId, status: await waitForRun(api, runId) };
}

async function multiTurn(api, route, root, ordered, csv, phase) {
  const plan = multiTurnPlan(ordered, csv);
  phase.strict = false;
  const fillers = [];
  for (const text of plan.fillers) fillers.push(await turn(api, route, text));
  await rm(path.join(root, "ledger-app/modules"), { recursive: true, force: true });
  return { plan, fillers, final: await turn(api, route, plan.prompt) };
}

function multiTurnReport(db, runId, multi) {
  const { plan, fillers, final } = multi;
  const ids = [runId, ...fillers.map(item => item.runId), final.runId];
  const effectiveInput = ids.reduce((sum, id) => sum + ledgerUsage(db, id).effectiveInput, 0);
  const grade = gradeRecallAnswer(finalAnswerBlocks(db, final.runId), plan, expected);
  return { questions: plan.questions, fillerStatus: fillers.map(item => item.status), finalRunId: final.runId, finalStatus: final.status,
    ...grade, conversationEffectiveInput: effectiveInput, final: { ...ledgerUsage(db, final.runId), ...recallUsage(db, final.runId), ...runContext(db, final.runId) } };
}

async function run(root, output) {
  const config = isolate(root);
  const ordered = await orderedFiles(root);
  const csv = new Set((await readdir(path.join(root, "ledger-app/data"))).filter(name => /^batch-\d+\.csv$/.test(name))
    .map(name => "ledger-app/data/" + name));
  const db = await openProDatabase(config.database);
  let host;
  try {
    await migrateDatabase(db);
    await migrateProDatabase(db);
    const auth = new AuthStore(db);
    const owner = await auth.createOwner({ actorId: "sonnet-local-eval", email: "sonnet-eval@example.test", password: randomUUID(), displayName: "Benchmark Sonnet" });
    await auth.completeOnboarding(owner.id, owner.displayName);
    const { token } = await auth.issue(owner.id, "session");
    const rejected = [], proposed = new Map();
    const values = await valueLines(root, ordered), phase = { strict: true };
    const observe = observeModel(root, ordered, csv, rejected, proposed, values, options.arm, phase);
    host = await startPro(config, { createModel: observe.factory });
    const api = client(host.address, token);
    const { conversationId } = await api("/api/v1/conversations", { title: "DG fixture " + model + " " + options.arm + " native Tool Search off" });
    const route = "/api/v1/conversations/" + conversationId + "/runs";
    const { runId } = await api(route, { input: { content: [{ type: "text", text: prompt }] }, options: { effort } });
    const observedStatus = await waitForRun(api, runId);
    // T1 metrics only: later turns append to the same observation arrays.
    const t1Requests = observe.requests.slice(), t1Series = observe.series.slice();
    const multi = options.suite === "multi" ? await multiTurn(api, route, root, ordered, csv, phase) : undefined;
    const ledger = new DatabaseSync(path.join(config.database.directory, "engine.db"), { readOnly: true });
    try {
      const report = { model, effort, arm: options.arm, suite: options.suite, features: options.features, compactAtTokens: resolveModelContextBudget(profile.provider, model).compactAtTokens,
        nativeToolSearch: false, fixtureHash: options.anyFixture ? hash(fixture) : fixtureHash, promptHash: hash(prompt), observedStatus,
        expected,
        ...summarize(ledger, runId, t1Requests, ordered, proposed, rejected, t1Series),
        ...(multi === undefined ? {} : { multiTurn: multiTurnReport(ledger, runId, multi) }) };
      await writeFile(output, JSON.stringify(report, null, 2) + "\n");
      console.log(JSON.stringify(report));
      return report.passed && (multi === undefined || report.multiTurn.correct === report.multiTurn.of);
    } finally { ledger.close(); }
  } finally {
    try { await host?.close(); } finally { await db.end(); }
    // --keep-db: the synthetic fixture ledger, for dg-ledger-diagnose.mjs and later audits.
    if (options.keepDb) await copyFile(path.join(config.database.directory, "engine.db"), path.resolve(options.keepDb));
  }
}

const output = options.output;
const archive = options.archive ?? fileURLToPath(new URL("../../tests/fixtures/dg-ledger-fixture.tar.gz", import.meta.url));
assert.ok(output, "Usage: dg-ledger-benchmark.mjs [--model m] [--arm a] [--compact-at n] [fixture.tar.gz] <report.json>");
const fixture = await readFile(archive);
// --any-fixture: a generated long fixture (100k+ context) is not the pinned DG archive, so its hash cannot be asserted.
if (!options.anyFixture) assert.equal(hash(fixture), fixtureHash, "Expected the exact DG 55-hop benchmark archive");
const parent = tmpdir(), root = await mkdtemp(path.join(parent, "viper-dg-benchmark-"));
try {
  // Extract the exact verified bytes so a concurrent edit to the input file cannot change what is unpacked.
  const verified = path.join(root, "fixture.tar.gz");
  await writeFile(verified, fixture);
  execFileSync("tar", ["-xf", verified, "-C", root], { windowsHide: true });
  await normalizePaths(path.join(root, "ledger-app"));
  process.exitCode = await run(root, path.resolve(output)) ? 0 : 1;
} finally {
  assert.match(path.relative(parent, root), /^viper-dg-benchmark-[a-z0-9]+$/i);
  await rm(root, { recursive: true, force: true });
}
