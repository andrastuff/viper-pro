// From apps/core: node --import tsx scripts/bench-compacted-facts.mjs ../../.viper/db/engine.db
// Read-only replay. Do not print tool contents. Use fresh message identities to measure cache misses.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { unlinkSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { keyValueLines } from "../src/runtime/compacted-facts.ts";

async function baseline() {
  const source = execFileSync("git", ["show", "e552810:apps/core/src/runtime/compacted-facts.ts"], { encoding: "utf8" });
  const file = new URL(`./bench-${randomUUID()}.ts`, import.meta.url);
  writeFileSync(file, source.replaceAll('from "./', 'from "../src/runtime/'), { flag: "wx" });
  try { return (await import(file.href)).keyValueLines; }
  finally { unlinkSync(file); }
}

const before = await baseline();
const db = new DatabaseSync(process.argv[2], { readOnly: true });
const rows = db.prepare("SELECT content FROM messages WHERE role = 'tool' ORDER BY position, id").all();
db.close();
const contents = rows.map(row => JSON.parse(row.content));
const mismatches = contents.filter(content => before({ content }) !== keyValueLines({ content })).length;
if (!contents.length || mismatches) throw new Error(`Rows: ${contents.length}, mismatches: ${mismatches}`);

function measure(fn) {
  const messages = contents.map(content => ({ content }));
  const start = performance.now();
  for (const message of messages) fn(message);
  return performance.now() - start;
}
const oldTimes = [], newTimes = [];
for (let i = -4; i < 20; i++) {
  const order = i % 2 ? [keyValueLines, before] : [before, keyValueLines];
  for (const fn of order) {
    const ms = measure(fn);
    if (i >= 0) (fn === before ? oldTimes : newTimes).push(ms);
  }
}
function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[9] + sorted[10]) / 2;
}
const baselineMs = median(oldTimes), candidateMs = median(newTimes);
console.log({ rows: contents.length, mismatches, baselineMs, candidateMs,
  reductionPercent: 100 * (1 - candidateMs / baselineMs),
  wins: newTimes.filter((time, i) => time < oldTimes[i]).length, pairs: oldTimes.length });
