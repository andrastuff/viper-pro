// VP-04.1 read-only aggregate waste measurement over local engine.db.
// Outputs aggregate counts and token/cost shares only; never prints prompts, paths or conversation text.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { CORE_PINNED_TOOLS, ENGINE_EAGER_TOOLS } from "../../src/config/core-tools.ts";

const defaultDb = path.resolve(import.meta.dirname, "../../../../.viper/db/engine.db");
const SINCE_DEC_16 = Date.parse("2026-12-16T00:00:00Z");
const PINNED_SET = new Set([
  ...CORE_PINNED_TOOLS, ...ENGINE_EAGER_TOOLS,
  "execute", "memory_list", "memory_read", "memory_propose", "memory_confirm", "memory_discard",
]);
const BUILD_CONFIG_RE = /(?:^|\/|\*)(?:package\.json|tsconfig(?:\.[\w-]+)?\.json|makefile|pyproject\.toml|setup\.py|cargo\.toml|go\.mod|justfile|turbo\.json|pnpm-workspace\.yaml)$/i;
const COMPILE_CMD_RE = /\b(?:(?:npx\s+)?tsc\b|typecheck\b|npm(?:\.cmd)?(?:\s+--prefix\s+\S+)?\s+(?:run\s+(?:build|verify|check|typecheck|lint|test\S*)|test\b)|pnpm(?:\s+--filter\s+\S+)?\s+(?:run\s+)?(?:build|test|check|verify|typecheck)|yarn\s+(?:build|test|typecheck)|node\b[^\n]*--test\b|pytest\b|cargo\s+(?:check|test|build)|go\s+(?:build|test))\b/i;
const BUILD_DISCOVERY_CMD_RE = /\b(?:Get-Content|cat|type)\s+[^\n]*package\.json|\bnpm(?:\.cmd)?\s+run\s*$/i;
const BUILD_DISCOVERY_ERR_RE = /missing script|unknown script|command not found|is not recognized as the name of a cmdlet|unknown option|no such option/i;
const MUTATING_SHELL_RE = /\b(?:git\s+(?:checkout|switch|reset|merge|rebase|apply|stash|pull|commit|clean)|rm\s|del\s|Remove-Item|Set-Content|Add-Content|Out-File|Copy-Item|Move-Item|mv\s|cp\s|npm(?:\.cmd)?\s+(?:install|ci|pack)|pip\s+install|sed\s+-i|perl\s+-pi|writeFile|writeFileSync)/i;
const OVERFLOW_PATH = /\S*\.viper[\\/]tmp[\\/][^\s"',]+/g;

function tierUsdPerM(provider, model) {
  const m = String(model).toLowerCase();
  if (provider === "anthropic") return m.includes("opus-5-5") ? 15 : m.includes("opus") ? 5 : m.includes("haiku") ? 1 : 3;
  if (provider === "qwen") return m.includes("flash") ? 0.15 : 1.2;
  return provider === "chatgpt" ? 2.5 : 0.5;
}

function callCost(row) {
  const input = Number(row.input_tokens ?? 0), output = Number(row.output_tokens ?? 0);
  const cacheRead = Math.min(input, Number(row.cache_read_tokens ?? 0));
  const cacheWrite = Math.min(Math.max(0, input - cacheRead), Number(row.cache_write_tokens ?? 0));
  const fresh = Math.max(0, input - cacheRead - cacheWrite);
  const anth = row.provider === "anthropic";
  const equiv = fresh + cacheWrite * (anth ? 1.25 : 1) + cacheRead * 0.1 + output * (anth ? 5 : 4);
  return { input, output, cacheRead, cacheWrite, fresh, equiv, usd: (equiv / 1e6) * tierUsdPerM(row.provider, row.model) };
}

const emptyBucket = () => ({ calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, fresh: 0, equiv: 0, usd: 0 });
const addBucket = (t, c, f = 1) => {
  t.calls += 1; t.input += Math.round(c.input * f); t.output += Math.round(c.output * f);
  t.cacheRead += Math.round(c.cacheRead * f); t.cacheWrite += Math.round(c.cacheWrite * f);
  t.fresh += Math.round(c.fresh * f); t.equiv += c.equiv * f; t.usd += c.usd * f;
};
const baseTool = n => { const s = String(n ?? ""), i = s.lastIndexOf("__"); return i >= 0 ? s.slice(i + 2) : s; };
const normPath = p => typeof p === "string" && p.trim() ? p.trim().replace(/\\/g, "/").toLowerCase() : null;
const sha1 = s => crypto.createHash("sha1").update(s).digest("hex");

function parseToolResult(raw) {
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return { text: "", json: null };
    let json = null;
    const parts = arr.map(b => {
      if (b?.type === "text") return String(b.text ?? "");
      if (b?.type === "json") { if (!json && b.data && typeof b.data === "object") json = b.data; return JSON.stringify(b.data); }
      return "";
    });
    return { text: parts.join("\n"), json };
  } catch { return { text: "", json: null }; }
}

function resultDigest(res) {
  const d = res.json;
  if (d && typeof d === "object") {
    if (typeof d.sha256 === "string" && d.sha256.length >= 16) return d.sha256;
    if (typeof d.content === "string") return sha1(d.content);
    if (typeof d.stdout === "string" || typeof d.stderr === "string") {
      return sha1(`${d.exitCode ?? ""}\0${String(d.stdout ?? "").replace(OVERFLOW_PATH, "")}\0${String(d.stderr ?? "").replace(OVERFLOW_PATH, "")}`);
    }
  }
  return sha1(res.text.replace(OVERFLOW_PATH, ""));
}

function readInterval(args, res) {
  const d = res.json, s0 = Number(d?.startLine);
  if (Number.isFinite(s0)) {
    const s = Math.max(1, Math.floor(s0)), e0 = Number(d?.endLine);
    const e = Number.isFinite(e0) && e0 >= s ? Math.floor(e0) : typeof d?.content === "string" ? s + Math.max(0, d.content.split(/\r?\n/).length - 1) : s + 249;
    return [s, e];
  }
  const s = Math.max(1, Math.floor(Number(args?.startLine ?? args?.offset ?? 1) || 1)), e0 = Number(args?.endLine ?? args?.limit);
  return [s, Number.isFinite(e0) && e0 >= s ? Math.floor(e0) : s + 249];
}

function overlap(intervals, [s, e]) {
  let cov = 0;
  for (const [a, b] of intervals) if (b >= s && a <= e) cov += Math.min(e, b) - Math.max(s, a) + 1;
  return cov / Math.max(1, e - s + 1);
}

function merge(intervals, next) {
  const out = [];
  for (const [s, e] of [...intervals, next].sort((x, y) => x[0] - y[0])) {
    const prev = out.at(-1);
    if (prev && s <= prev[1] + 1) prev[1] = Math.max(prev[1], e); else out.push([s, e]);
  }
  return out;
}

export function analyzePeriod(db, minCreatedMs) {
  const runs = db.prepare("SELECT id, created_at_ms FROM runs WHERE created_at_ms >= ? ORDER BY created_at_ms ASC").all(minCreatedMs);
  const runSet = new Set(runs.map(r => r.id)), callsByRun = new Map();
  const rows = db.prepare(`SELECT m.* FROM model_calls m JOIN runs r ON r.id = m.run_id
    WHERE r.created_at_ms >= ? AND m.usage_source = 'provider' AND m.input_tokens IS NOT NULL ORDER BY m.started_at_ms ASC, m.rowid ASC`).all(minCreatedMs);
  for (const c of rows) if (runSet.has(c.run_id)) { const l = callsByRun.get(c.run_id) ?? []; l.push(c); callsByRun.set(c.run_id, l); }

  const total = emptyBucket();
  const phases = { firstCallOfRun: emptyBucket(), ttlExpiredGapGt5m: emptyBucket(), compactionDropInput: emptyBucket(),
    otherMidRunRewrite: emptyBucket(), steadyCacheHitStep: emptyBucket(), failedModelCalls: emptyBucket() };

  for (const [, calls] of callsByRun) {
    let prevEnd = null, prevIn = null;
    calls.forEach((call, idx) => {
      const c = callCost(call); addBucket(total, c);
      if (call.outcome === "failed") addBucket(phases.failedModelCalls, c);
      const gap = prevEnd !== null && call.started_at_ms != null ? call.started_at_ms - prevEnd : null;
      const miss = c.input > 0 && (c.cacheWrite + c.fresh) / c.input > 0.5;
      if (idx === 0) addBucket(phases.firstCallOfRun, c);
      else if (miss && gap !== null && gap > 295_000) addBucket(phases.ttlExpiredGapGt5m, c);
      else if (miss && prevIn !== null && c.input < prevIn * 0.85) addBucket(phases.compactionDropInput, c);
      else if (miss) addBucket(phases.otherMidRunRewrite, c);
      else addBucket(phases.steadyCacheHitStep, c);
      prevEnd = call.ended_at_ms ?? call.started_at_ms ?? prevEnd; prevIn = c.input;
    });
  }

  const makeCat = () => ({ toolCalls: 0, rawChars: 0, pureSteps: emptyBucket(), proRatedSteps: emptyBucket() });
  const rereadWithin = makeCat(), rereadCross = makeCat(), compWithinUnch = makeCat(), compWithinChg = makeCat(), compCrossUnch = makeCat();
  const irr = { discoveryCalls: 0, unpinnedCalls: 0, schemaOrUnknownFailures: 0, unpinnedNextStepMiss: emptyBucket(), proRatedSteps: emptyBucket() };
  const build = { configReadsFirst: 0, configReadsRepeat: 0, guessedBuildFailures: 0, proRatedSteps: emptyBucket() };
  let changedReads = 0, freshReads = 0, validCompiles = 0, globalEpoch = 0;
  const crossReads = new Map(), crossCompiles = new Map(), crossConfigs = new Set();
  const msgsStmt = db.prepare("SELECT role, content, tool_calls, tool_call_id, outcome, actor_id FROM messages WHERE run_id = ? ORDER BY position ASC");

  for (const run of runs) {
    const okCalls = (callsByRun.get(run.id) ?? []).filter(c => c.outcome !== "failed");
    const msgs = msgsStmt.all(run.id), results = new Map();
    for (const m of msgs) if (m.role === "tool" && m.tool_call_id) results.set(m.tool_call_id, { ...parseToolResult(m.content), outcome: m.outcome });
    const withinReads = new Map(), withinCompiles = new Map(), seenUnpinned = new Set();
    let runEpoch = 0, aIdx = 0;

    for (const m of msgs) {
      if (m.role !== "assistant") continue;
      const mc = okCalls[aIdx], nextMc = okCalls[aIdx + 1]; aIdx++;
      if (!m.tool_calls) continue;
      let parsed = []; try { parsed = JSON.parse(m.tool_calls); } catch { continue; }
      if (!Array.isArray(parsed) || !parsed.length) continue;
      let newUnpinned = false;

      const flags = parsed.map(tc => {
        const raw = String(tc.name ?? ""), name = baseTool(raw), args = tc.arguments ?? {}, actor = m.actor_id ?? "";
        const res = results.get(tc.id) ?? { text: "", json: null, outcome: "unknown" }, digest = resultDigest(res);
        const p = normPath(args.path ?? args.file ?? args.include), cmd = String(args.command ?? "");
        if (!PINNED_SET.has(name)) { irr.unpinnedCalls++; if (!seenUnpinned.has(name)) { seenUnpinned.add(name); newUnpinned = true; } }
        if (name === "search_tools" || name === "call_tool" || raw.startsWith("viper__")) { irr.discoveryCalls++; return "disc"; }
        if (/Unknown tool:|do not match the advertised schema|must NOT have additional properties|must have required property/i.test(res.text)) {
          irr.schemaOrUnknownFailures++; return "schema";
        }
        if (["os_file_write", "os_file_edit", "os_git_rollback", "os_git_checkpoint", "python_execute"].includes(name)) {
          runEpoch++; globalEpoch++; if (p) { withinReads.delete(p); crossReads.delete(`${actor}|${p}`); } return "mut";
        }
        if ((name === "os_shell_exec" || name === "sandbox_exec") && MUTATING_SHELL_RE.test(cmd)) { runEpoch++; globalEpoch++; }

        let repCfg = false;
        if (((["os_file_read", "os_code_outline", "os_grep"].includes(name)) && p && BUILD_CONFIG_RE.test(p))
            || ((name === "os_shell_exec" || name === "sandbox_exec") && BUILD_DISCOVERY_CMD_RE.test(cmd))) {
          const ck = `${actor}|${p ?? cmd.trim()}`;
          if (crossConfigs.has(ck)) { build.configReadsRepeat++; repCfg = true; } else { crossConfigs.add(ck); build.configReadsFirst++; }
        }
        if ((name === "os_shell_exec" || name === "sandbox_exec") && (res.outcome !== "success" || (res.json?.exitCode ?? 0) !== 0) && BUILD_DISCOVERY_ERR_RE.test(res.text)) {
          build.guessedBuildFailures++; return "bfail";
        }

        if (["os_file_read", "os_code_outline", "conversation_read"].includes(name) && res.outcome === "success") {
          const rk = name === "conversation_read" ? `conv:${args.conversationId ?? ""}:${args.messageId ?? args.fromPosition ?? "latest"}:${args.offset ?? 0}`
            : p ? (name === "os_code_outline" ? `${p}#outline:${args.query ?? ""}` : p) : null;
          if (rk) {
            const iv = name === "os_file_read" ? readInterval(args, res) : [1, 250], pw = withinReads.get(rk);
            if (pw) {
              if (res.json?.sha256 && pw.sha && res.json.sha256 !== pw.sha) { withinReads.set(rk, { sha: res.json.sha256, digest, ivs: [iv] }); changedReads++; return "rchg"; }
              if (overlap(pw.ivs, iv) >= 0.5 && (!res.json?.sha256 ? pw.digest === digest : true)) {
                pw.ivs = merge(pw.ivs, iv); rereadWithin.toolCalls++; rereadWithin.rawChars += res.text.length; return repCfg ? "rw_b" : "rw";
              }
              pw.ivs = merge(pw.ivs, iv);
            } else withinReads.set(rk, { sha: res.json?.sha256 ?? null, digest, ivs: [iv] });

            if (!rk.startsWith("conv:")) {
              const ck = `${actor}|${rk}`, pc = crossReads.get(ck);
              if (pc) {
                const same = res.json?.sha256 && pc.sha ? res.json.sha256 === pc.sha : pc.digest === digest;
                if (!same) { crossReads.set(ck, { sha: res.json?.sha256 ?? null, digest, ivs: [iv] }); changedReads++; return "rchg"; }
                if (overlap(pc.ivs, iv) >= 0.5) {
                  pc.ivs = merge(pc.ivs, iv); rereadCross.toolCalls++; rereadCross.rawChars += res.text.length; return repCfg ? "rc_b" : "rc";
                }
                pc.ivs = merge(pc.ivs, iv);
              } else crossReads.set(ck, { sha: res.json?.sha256 ?? null, digest, ivs: [iv] });
            }
            freshReads++; return repCfg ? "b_only" : "fresh";
          }
        }

        const isCheck = name === "os_project_check", isComp = (name === "os_shell_exec" || name === "sandbox_exec") && COMPILE_CMD_RE.test(cmd);
        if (isCheck || isComp) {
          const ck = isCheck ? `check:${args.cwd ?? "."}:${JSON.stringify(args.checks ?? null)}:${JSON.stringify(args.tests ?? null)}` : `shell:${args.cwd ?? "."}:${cmd.trim().replace(/\s+/g, " ")}`;
          const pw = withinCompiles.get(ck), pc = crossCompiles.get(`${actor}|${ck}`);
          withinCompiles.set(ck, { ep: runEpoch, digest }); crossCompiles.set(`${actor}|${ck}`, { ep: globalEpoch, digest });
          if (pw && pw.ep === runEpoch) { if (pw.digest === digest) { compWithinUnch.toolCalls++; return "cwu"; } compWithinChg.toolCalls++; return "cwc"; }
          if (pc && pc.ep === globalEpoch && pc.digest === digest) { compCrossUnch.toolCalls++; return "ccu"; }
          validCompiles++; return "cval";
        }
        return repCfg ? "b_only" : "other";
      });

      if (newUnpinned && nextMc) {
        const nc = callCost(nextMc);
        if (nc.input > 0 && (nc.cacheWrite + nc.fresh) / nc.input > 0.5) addBucket(irr.unpinnedNextStepMiss, nc);
      }
      if (!mc) continue;
      const sc = callCost(mc), n = flags.length, frac = set => flags.filter(x => set.has(x)).length / n;
      const attr = (cat, set) => { const f = frac(set); if (f > 0) { addBucket(cat.proRatedSteps, sc, f); if (f === 1) addBucket(cat.pureSteps, sc); } };
      attr(rereadWithin, new Set(["rw", "rw_b"])); attr(rereadCross, new Set(["rc", "rc_b"]));
      attr(compWithinUnch, new Set(["cwu"])); attr(compWithinChg, new Set(["cwc"])); attr(compCrossUnch, new Set(["ccu"]));
      const fd = frac(new Set(["disc", "schema"])); if (fd > 0) addBucket(irr.proRatedSteps, sc, fd);
      const fb = frac(new Set(["bfail", "rw_b", "rc_b", "b_only"])); if (fb > 0) addBucket(build.proRatedSteps, sc, fb);
    }
  }

  const pct = b => ({ calls: b.calls, cacheHitTokens: b.cacheRead, cacheMissTokens: b.cacheWrite + b.fresh, outputTokens: b.output,
    shareOfEquivPct: total.equiv > 0 ? Number(((b.equiv / total.equiv) * 100).toFixed(2)) : 0,
    shareOfUsdPct: total.usd > 0 ? Number(((b.usd / total.usd) * 100).toFixed(2)) : 0 });
  const fmtCat = c => ({ toolCalls: c.toolCalls, ...(c.rawChars ? { rawChars: c.rawChars } : {}), pureSteps: pct(c.pureSteps), proRatedSteps: pct(c.proRatedSteps) });
  return {
    runs: runs.length, measuredRuns: callsByRun.size,
    total: { calls: total.calls, input: total.input, output: total.output, cacheRead: total.cacheRead, cacheWrite: total.cacheWrite,
      fresh: total.fresh, equiv: Math.round(total.equiv), usdEstimate: Number(total.usd.toFixed(2)),
      cacheHitRatioPct: total.input > 0 ? Number(((total.cacheRead / total.input) * 100).toFixed(2)) : 0 },
    whereCostGoes: Object.fromEntries(Object.entries(phases).map(([k, b]) => [k, pct(b)])),
    vp04Categories: {
      sameRevRereadWithinRun_unchanged: fmtCat(rereadWithin), sameRevRereadCrossRun_unchanged: fmtCat(rereadCross),
      rereadChangedContent_toolCalls: changedReads, freshOrPagedReads_toolCalls: freshReads,
      repeatedCompileWithinRun_unchanged: fmtCat(compWithinUnch), repeatedCompileWithinRun_changed: fmtCat(compWithinChg),
      repeatedCompileCrossRun_unchanged: fmtCat(compCrossUnch), compileFirstOrAfterMutation_toolCalls: validCompiles,
      irrelevantOrDiscoveryTools: { discoveryCalls: irr.discoveryCalls, unpinnedCalls: irr.unpinnedCalls,
        schemaOrUnknownFailures: irr.schemaOrUnknownFailures, unpinnedNextStepMiss: pct(irr.unpinnedNextStepMiss), proRatedSteps: pct(irr.proRatedSteps) },
      buildCommandDiscovery: { configReadsFirst: build.configReadsFirst, configReadsRepeat: build.configReadsRepeat,
        guessedBuildFailures: build.guessedBuildFailures, proRatedSteps: pct(build.proRatedSteps) },
    },
  };
}

const includeAll = process.argv.includes("--all");
const outIdx = process.argv.indexOf("--out");
const outFile = outIdx >= 0 ? process.argv[outIdx + 1] : null;
const dbArg = process.argv.slice(2).find((a, i, arr) => !a.startsWith("--") && arr[i - 1] !== "--out");
const db = new DatabaseSync(dbArg ? path.resolve(dbArg) : defaultDb, { readOnly: true });
try {
  const report = { measuredAt: new Date().toISOString(), sinceDec16: analyzePeriod(db, SINCE_DEC_16), ...(includeAll ? { allHistory: analyzePeriod(db, 0) } : {}) };
  const json = JSON.stringify(report, null, 2);
  if (outFile) await fs.writeFile(path.resolve(outFile), json + "\n");
  console.log(json);
} finally { db.close(); }
