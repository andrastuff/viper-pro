// node scripts/eval/ledger-grade.mjs <engine.db> <run-id> <chain-expected.json>
import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

const fields = ["total", "code", "hops"];
const integer = /^\d{1,3}(?:[., ]\d{3})+$/;

function number(text) {
  return Number(integer.test(text) ? text.replace(/[., ]/g, "") : text);
}

function answers(blocks) {
  return blocks.flatMap(block => {
    if (block?.type === "json") return [block.data];
    if (block?.type !== "text" || typeof block.text !== "string") return [];
    return (block.text.match(/\{[^{}]*\}/g) ?? []).flatMap(chunk => {
      try { return [JSON.parse(chunk)]; } catch { return []; }
    });
  }).filter(value => value && fields.every(field => Object.hasOwn(value, field)));
}

function legacyFields(blocks) {
  const label = { total: /^total(?:\s+semua)?(?:\s+value)?\b/i, code: /^(?:kode[ _]akhir|code)\b/i, hops: /^(?:jumlah\s+hop|hops)\b/i };
  const lines = blocks.filter(block => block?.type === "text").flatMap(block => String(block.text ?? "").split("\n"))
    .map(line => line.replace(/[`*]/g, "").replace(/^[\s|–—-]+/, ""));
  const values = {};
  for (const field of fields) {
    const matched = lines.filter(line => label[field].test(line));
    const choices = new Set(matched.map(line => {
      const value = line.replace(label[field], "").replace(/^[\s:=|–—-]+/, "");
      if (field === "code") return value.match(/^[\w-]+/)?.[0];
      const numeral = value.match(/^(?:\d{1,3}(?:[., ]\d{3})+|\d+)\b/)?.[0];
      return numeral === undefined ? undefined : number(numeral);
    }));
    if (choices.size === 1) values[field] = [...choices][0];
  }
  return values;
}

export function gradeLedgerAnswer(status, blocks, expected) {
  if (!Number.isSafeInteger(expected?.total) || !Number.isSafeInteger(expected.hops) || typeof expected.code !== "string") {
    throw new Error("Invalid ledger fixture expectations");
  }
  const structured = answers(blocks);
  const candidates = structured.length ? structured : [legacyFields(blocks)];
  const answerExact = candidates.every(value => fields.every(field => value[field] === expected[field]));
  return { status, answerExact, passed: status === "completed" && answerExact };
}

export function gradeLedgerRun(db, runId, expected) {
  const row = db.prepare(`SELECT r.status,
    (SELECT m.content FROM messages m WHERE m.run_id = r.id AND m.role = 'assistant'
      ORDER BY m.position DESC LIMIT 1) AS content
    FROM runs r WHERE r.id = ?`).get(runId);
  if (!row) throw new Error("Run not found in the engine ledger");
  const blocks = row.content ? JSON.parse(row.content) : [];
  const usage = db.prepare(`SELECT count(*) AS calls, count(CASE WHEN usage_source = 'provider' THEN input_tokens END) AS measured,
    sum(CASE WHEN usage_source = 'provider' THEN input_tokens END) AS input,
    sum(CASE WHEN usage_source = 'provider' AND input_tokens IS NOT NULL THEN cache_read_tokens END) AS cached,
    count(CASE WHEN usage_source = 'provider' AND input_tokens IS NOT NULL THEN cache_read_tokens END) AS cache_measured
    FROM model_calls WHERE run_id = ? AND outcome <> 'pending'`).get(runId);
  const freshInputTokens = usage.measured > 0 && usage.measured === usage.cache_measured ? Math.max(0, usage.input - usage.cached) : null;
  return { ...gradeLedgerAnswer(row.status, blocks, expected), modelCalls: usage.calls, measuredCalls: usage.measured,
    inputTokens: usage.input, freshInputTokens };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const [file, runId, expected] = process.argv.slice(2);
  if (!file || !runId || !expected) throw new Error("Usage: ledger-grade.mjs <engine.db> <run-id> <chain-expected.json>");
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const result = gradeLedgerRun(db, runId, JSON.parse(readFileSync(expected, "utf8")));
    console.log(JSON.stringify({ runId, ...result }));
    process.exitCode = result.passed ? 0 : 1;
  } finally { db.close(); }
}
