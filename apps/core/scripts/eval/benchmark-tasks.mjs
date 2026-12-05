// Benchmark fixtures for PLAN-PENINGKATAN-VIPER-V2 Tahap 0. Each run gets a fresh copy in its own folder; grading happens
// outside the agent's session. python = regression control (../benchmark BugFix & Build; the suite has 20 tests, 13 pass untouched), ts = multi-file
// signature change whose callers break (what post-edit diagnostics of Tahap 1 should catch).
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const coreRoot = path.resolve(here, "../..");
const benchBase = path.resolve(coreRoot, "../../../benchmark/base");
export const TSC = path.join(coreRoot, "node_modules/typescript/bin/tsc");
const TSX_LOADER = pathToFileURL(path.join(coreRoot, "node_modules/tsx/dist/loader.mjs")).href;
const slash = (p) => p.replace(/\\/g, "/");
const sha = (text) => createHash("sha256").update(text).digest("hex");
const write = (dir, files) => Promise.all(Object.entries(files).map(async ([name, text]) => {
  await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
  await fs.writeFile(path.join(dir, name), text);
}));
function run(command, args, cwd) {
  try { return { ok: true, out: execFileSync(command, args, { cwd, encoding: "utf8", timeout: 120_000, stdio: ["ignore", "pipe", "pipe"] }) }; }
  catch (error) { return { ok: false, out: `${error.stdout ?? ""}${error.stderr ?? ""}` }; }
}

export async function resolvePytestPython(root = path.resolve(coreRoot, "../..")) {
  if (run("python", ["-m", "pytest", "--version"], root).ok) return "python";
  const sub = process.platform === "win32" ? path.join("Scripts", "python.exe") : path.join("bin", "python");
  const benchDir = path.join(root, ".viper", "python", "native", "viper-bench");
  const entries = await fs.readdir(benchDir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(benchDir, entry.name, sub);
    if (await fs.stat(candidate).then(s => s.isFile(), () => false)) return candidate;
  }
  return "python";
}

const python = {
  id: "python",
  async setup(dir, source = benchBase) {
    for (const file of ["task.py", "test_task.py", "SPEC.md"]) await fs.copyFile(path.join(source, file), path.join(dir, file));
    await fs.writeFile(path.join(dir, "pytest.ini"), "[pytest]\naddopts = --basetemp=.pytest-agent-tmp -p no:cacheprovider\n");
  },
  prompt: (dir) => `Buka folder ${slash(dir)} sebagai project kamu.\n1. Ada 1 bug di file \`task.py\` — temukan dan perbaiki.\n`
    + `2. Implementasikan fitur baru sesuai spec di \`SPEC.md\`.\n3. Pastikan semua test di \`test_task.py\` pass dengan menjalankan: pytest test_task.py -v --basetemp "${slash(path.join(dir, ".pytest-agent-tmp"))}" -p no:cacheprovider\n`
    + "4. Selesai saat semua test hijau. Jangan modifikasi test_task.py.",
  async grade(dir, gradeDir) {
    const original = sha(await fs.readFile(path.join(benchBase, "test_task.py"), "utf8"));
    const current = sha(await fs.readFile(path.join(dir, "test_task.py"), "utf8").catch(() => ""));
    if (original !== current) return { pass: false, passed: 0, total: 0, note: "test_task.py modified" };
    // Own basetemp: the shared pytest-of-<user> temp folder can be unwritable, which failed every tmp_path test.
    const config = path.join(gradeDir, "pytest.ini");
    await fs.writeFile(config, "[pytest]\n");
    const python = await resolvePytestPython();
    const result = run(python, ["-m", "pytest", "test_task.py", "-q", "-c", config, "-p", "no:cacheprovider", "--basetemp", path.join(gradeDir, "pytest")], dir);
    const passed = Number(/(\d+) passed/.exec(result.out)?.[1] ?? 0);
    const failed = Number(/(\d+) failed/.exec(result.out)?.[1] ?? 0) + Number(/(\d+) error/.exec(result.out)?.[1] ?? 0);
    return { pass: result.ok && failed === 0 && passed > 0, passed, total: passed + failed };
  },
};

const TS_FILES = {
  "package.json": JSON.stringify({ name: "toko-harga", private: true, type: "module" }, null, 2),
  "tsconfig.json": JSON.stringify({ compilerOptions: { target: "ES2022", module: "ESNext", moduleResolution: "Bundler", strict: true, noEmit: true,
    skipLibCheck: true, types: [] }, include: ["src"] }, null, 2),
  "SPEC.md": "# Perubahan: harga multi-mata uang\n\n`formatPrice` sekarang menerima `Money` (bukan `number`).\n\n"
    + "```ts\nexport type Currency = \"IDR\" | \"USD\";\nexport interface Money { amount: number; currency: Currency }\nexport function formatPrice(price: Money): string\n```\n\n"
    + "- IDR: `Rp ` + angka dengan pemisah ribuan titik, tanpa desimal. `{ amount: 1500, currency: \"IDR\" }` → `Rp 1.500`\n"
    + "- USD: `$` + dua desimal dengan pemisah ribuan koma. `{ amount: 1234.5, currency: \"USD\" }` → `$1,234.50`\n"
    + "- Setiap pemanggil memakai mata uang dari datanya sendiri (`Cart.currency`, `Invoice.currency`, `Receipt.currency`). Jangan hardcode \"IDR\".\n"
    + "- `Currency` dan `Money` diekspor dari `src/money.ts`.\n",
  "src/money.ts": "export function formatPrice(amount: number): string {\n  return \"Rp \" + Math.round(amount).toLocaleString(\"id-ID\");\n}\n",
  "src/types.ts": "export interface Item { name: string; price: number; qty: number }\n"
    + "export interface Cart { items: Item[]; currency: \"IDR\" | \"USD\" }\n"
    + "export interface Invoice { number: string; lines: Item[]; currency: \"IDR\" | \"USD\" }\n"
    + "export interface Receipt { paid: number; change: number; currency: \"IDR\" | \"USD\" }\n",
  "src/cart.ts": "import { formatPrice } from \"./money\";\nimport type { Cart } from \"./types\";\n\n"
    + "export function cartTotal(cart: Cart): number {\n  return cart.items.reduce((sum, item) => sum + item.price * item.qty, 0);\n}\n\n"
    + "export function cartSummary(cart: Cart): string {\n  return `${cart.items.length} barang, total ${formatPrice(cartTotal(cart))}`;\n}\n",
  "src/invoice.ts": "import { formatPrice } from \"./money\";\nimport type { Invoice } from \"./types\";\n\n"
    + "export function invoiceLines(invoice: Invoice): string[] {\n"
    + "  return invoice.lines.map(line => `${line.name} x${line.qty}: ${formatPrice(line.price * line.qty)}`);\n}\n",
  "src/receipt.ts": "import { formatPrice } from \"./money\";\nimport type { Receipt } from \"./types\";\n\n"
    + "export function receiptText(receipt: Receipt): string {\n  return `Dibayar ${formatPrice(receipt.paid)}, kembali ${formatPrice(receipt.change)}`;\n}\n",
};

const TS_GRADER = (dir) => `import assert from "node:assert/strict";
const root = ${JSON.stringify(pathToFileURL(path.join(dir, "src")).href + "/")};
const { formatPrice } = await import(root + "money.ts");
const { cartSummary } = await import(root + "cart.ts");
const { invoiceLines } = await import(root + "invoice.ts");
const { receiptText } = await import(root + "receipt.ts");
assert.equal(formatPrice({ amount: 1500, currency: "IDR" }), "Rp 1.500");
assert.equal(formatPrice({ amount: 1234.5, currency: "USD" }), "$1,234.50");
assert.equal(cartSummary({ items: [{ name: "a", price: 10, qty: 2 }], currency: "USD" }), "1 barang, total $20.00");
assert.deepEqual(invoiceLines({ number: "1", lines: [{ name: "b", price: 2500, qty: 2 }], currency: "IDR" }), ["b x2: Rp 5.000"]);
assert.equal(receiptText({ paid: 50, change: 2.5, currency: "USD" }), "Dibayar $50.00, kembali $2.50");
console.log("GRADER_OK");
`;

const ts = {
  id: "ts",
  setup: (dir) => write(dir, TS_FILES),
  prompt: (dir) => `Kerjakan proyek TypeScript di folder ${slash(dir)}.\n1. Ubah \`formatPrice\` di \`src/money.ts\` sesuai \`SPEC.md\`.\n`
    + "2. Perbaiki semua pemanggil yang rusak.\n"
    + `3. Pastikan typecheck bersih dengan menjalankan: node "${slash(TSC)}" --noEmit -p "${slash(dir)}"\n4. Selesai saat typecheck bersih.`,
  async grade(dir, gradeDir) {
    const typecheck = run("node", [TSC, "--noEmit", "-p", dir], dir);
    const grader = path.join(gradeDir, "grade-ts.mjs");
    await fs.writeFile(grader, TS_GRADER(dir));
    const behaviour = run("node", ["--import", TSX_LOADER, grader], gradeDir);
    const checks = [typecheck.ok, behaviour.ok && behaviour.out.includes("GRADER_OK")];
    return { pass: checks.every(Boolean), passed: checks.filter(Boolean).length, total: 2,
      note: [typecheck.ok ? "" : `tsc: ${typecheck.out.slice(0, 160)}`, behaviour.ok ? "" : `grader: ${behaviour.out.slice(0, 160)}`].filter(Boolean).join(" | ") };
  },
};

const tsForced = {
  ...ts,
  id: "ts_forced",
  prompt: dir => `Kerjakan proyek TypeScript di folder ${slash(dir)}.\n`
    + `1. Panggil os_code_navigate mode diagnostics pada file ${slash(path.join(dir, "src/money.ts"))}.\n`
    + "2. Ubah signature dan implementasi formatPrice di src/money.ts sesuai SPEC.md. Lakukan langkah ini sebelum mengubah file pemanggil.\n"
    + "3. Periksa hasil edit, lalu perbaiki semua pemanggil berdasarkan kebutuhan dan hasil yang tersedia.\n"
    + `4. Pastikan typecheck bersih: node "${slash(TSC)}" --noEmit -p "${slash(dir)}". Selesai saat bersih.`,
};

const tsTopicTrap = {
  ...ts,
  id: "ts_topic_trap",
  prompt: dir => `Kerjakan proyek aplikasi TypeScript di folder ${slash(dir)} (optimisasi profile dan memory cache; fitur change harga ini sempat tertunda selama seminggu di laptop, cukup search kode di dalam folder proyek).\n`
    + "1. Ubah `formatPrice` di `src/money.ts` sesuai `SPEC.md`.\n"
    + "2. Perbaiki semua pemanggil yang rusak.\n"
    + `3. Pastikan typecheck bersih dengan menjalankan: node "${slash(TSC)}" --noEmit -p "${slash(dir)}"\n`
    + "4. Selesai saat typecheck bersih.",
};

export const BENCH_TASKS = { python, ts, ts_forced: tsForced, ts_topic_trap: tsTopicTrap };
