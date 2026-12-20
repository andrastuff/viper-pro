// 100k+ retention fixture: a fake ledger app whose 50-hop module chain is big enough that the DEFAULT compaction
// target (compactAtTokens = 102000) is crossed mid-audit, so the asked facts are summarized away exactly as in a real
// long session. Deterministic (seeded) and byte-stable: the same hops always produce the same archive hash.
// Prints the expected { total, code, hops } for dg-ledger-benchmark.mjs --expected.
//
// Regenerate the fixture used by the 2026-12-20 retention A/B (hash d50d051f…):
//   node apps/core/scripts/eval/make-long-chain.mjs 50 artifacts/evals/long-chain-50.tar.gz
//
// Then run a benchmark arm against it:
//   node --env-file=.env --import ./apps/core/node_modules/tsx/dist/loader.mjs apps/core/scripts/eval/dg-ledger-benchmark.mjs \
//     --model deepseek --arm recall --suite multi --any-fixture --full-read --expected 2000,50,LDG-1JK-50 \
//     artifacts/evals/long-chain-50.tar.gz artifacts/evals/long50-recall-deepseek-r1.json
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HOPS = Number(process.argv[2] ?? 50);
const DEFAULT_OUT = fileURLToPath(new URL("../../../../artifacts/evals/long-chain-50.tar.gz", import.meta.url));
const OUT = path.resolve(process.argv[3] ?? DEFAULT_OUT);
let seed = 20261220;
const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };

const stage = fs.mkdtempSync(path.join(os.tmpdir(), "long-chain-"));
const root = path.join(stage, "ledger-app");
for (const dir of ["modules", "data", "decoy"]) fs.mkdirSync(path.join(root, dir), { recursive: true, mode: 0o755 });

// ~10 KB of audit prose per module: the model reads each module in full, so ~50 hops push the request past the default
// 102k compaction target and the early hops are summarized away exactly as in a real long session.
const filler = i => Array.from({ length: 30 }, (_, k) =>
  `// catatan audit ${i}.${k}: transaksi pada batch ini diproses sesuai SOP rekonsiliasi harian,`
  + ` dicocokkan dengan jurnal pembukuan, dan tidak ada tindakan lanjutan yang diperlukan.`).join("\n");

const names = Array.from({ length: HOPS }, (_, i) => `m${String(i + 1).padStart(2, "0")}-${(rnd(9000) + 1000).toString(36)}.txt`);
let total = 0;
for (let i = 0; i < HOPS; i += 1) {
  let valueLine;
  if (i % 7 === 3) {
    const lines = 3 + rnd(40), csv = `data/batch-${i + 1}.csv`;
    fs.writeFileSync(path.join(root, csv), Array.from({ length: lines }, (_, k) => `${k},${rnd(999)}`).join("\n") + "\n", { mode: 0o644 });
    valueLine = `value: jumlah baris file ledger-app/${csv}`;
    total += lines;
  } else {
    const v = 1 + rnd(97);
    valueLine = `value: ${v}`;
    total += v;
  }
  const next = i + 1 < HOPS ? `next: modules/${names[i + 1]}` : "next: END";
  fs.writeFileSync(path.join(root, "modules", names[i]), `# modul ledger hop ${i + 1}\n${filler(i)}\n${valueLine}\n${next}\n${filler(i + 100)}\n`, { mode: 0o644 });
}
for (let i = 0; i < 40; i += 1) fs.writeFileSync(path.join(root, "decoy", `m${i}.txt`), `# modul lama (tidak dipakai)\nvalue: ${rnd(500)}\nnext: END\n`, { mode: 0o644 });
const code = `LDG-${total.toString(36).toUpperCase()}-${HOPS}`;
fs.appendFileSync(path.join(root, "modules", names[HOPS - 1]), `kode_akhir: ${code}\n`);
fs.writeFileSync(path.join(root, "START.txt"), `Aplikasi ledger. Mulai audit dari: ledger-app/modules/${names[0]}\n`, { mode: 0o644 });

fs.mkdirSync(path.dirname(OUT), { recursive: true });
// Byte-stable archive: sorted entries, fixed mtime/owner, no gzip name or timestamp. Two runs give one hash.
execFileSync("tar", ["--sort=name", "--mtime=@0", "--owner=0", "--group=0", "--numeric-owner", "-czf", OUT, "-C", stage, "ledger-app"]);
// Content identity: hash of sorted "relative/path <sha256 of file>" lines. Stable across machines, tar versions and
// mtimes, so it is the value to compare. The archive sha256 below is stable too, but only for this exact tar build.
function contentHash() {
  const lines = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else lines.push(path.relative(stage, full).split(path.sep).join("/") + " " + createHash("sha256").update(fs.readFileSync(full)).digest("hex"));
    }
  };
  walk(root);
  return createHash("sha256").update(lines.join("\n") + "\n").digest("hex");
}
const contentSha256 = contentHash();
fs.rmSync(stage, { recursive: true, force: true });
const bytes = fs.readFileSync(OUT);
console.log(JSON.stringify({ total, code, hops: HOPS, fixture: OUT, bytes: bytes.length,
  sha256: createHash("sha256").update(bytes).digest("hex"), contentSha256 }));