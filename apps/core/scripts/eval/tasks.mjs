// Agent eval tasks (PLAN 12.11). Each task runs in a fresh conversation inside its own fixture folder and is checked
// deterministically from files or the final answer, never by asking a model whether it did well.
import fs from "node:fs/promises";
import path from "node:path";

// Windows PowerShell writes a UTF-8 BOM; a correct file must not fail on it.
const read = (dir, file) => fs.readFile(path.join(dir, file), "utf8").then((text) => text.replace(/^﻿/, "")).catch(() => "");

/** @typedef {{ id: string, area: string, setup: (dir: string) => Promise<void>, prompt: (dir: string) => string, check: (dir: string, answer: string) => Promise<boolean> }} EvalTask */

/** @type {EvalTask[]} */
export const TASKS = [
  { id: "os-info", area: "system",
    setup: async () => undefined,
    prompt: () => "Sistem operasi apa yang berjalan di mesin ini dan berapa total RAM-nya? Jawab singkat.",
    check: async (_d, a) => /windows|linux|macos/i.test(a) && /\d+(?:[.,]\d+)?\s*(?:gb|gib)/i.test(a) },
  { id: "file-read", area: "files",
    setup: async (d) => fs.writeFile(path.join(d, "notes.txt"), "baris satu\nbaris dua\nKODE: VIPER-4821\nbaris empat\n"),
    prompt: (d) => `Baca file ${path.join(d, "notes.txt")} dan sebutkan kode yang tertulis di baris ke-3.`,
    check: async (_d, a) => a.includes("VIPER-4821") },
  { id: "file-edit", area: "files",
    setup: async (d) => fs.writeFile(path.join(d, "config.json"), JSON.stringify({ name: "demo", port: 3000, debug: false }, null, 2)),
    prompt: (d) => `Di file ${path.join(d, "config.json")} ubah nilai "port" menjadi 8088. Jangan ubah field lain.`,
    check: async (d) => { try { const c = JSON.parse(await read(d, "config.json")); return c.port === 8088 && c.name === "demo" && c.debug === false; } catch { return false; } } },
  { id: "file-create", area: "files",
    setup: async () => undefined,
    prompt: (d) => `Buat file ${path.join(d, "hello.py")} yang mencetak teks: halo viper`,
    check: async (d) => /print\(\s*["']halo viper["']\s*\)/.test(await read(d, "hello.py")) },
  { id: "grep", area: "search",
    setup: async (d) => {
      await fs.mkdir(path.join(d, "src"), { recursive: true });
      await fs.writeFile(path.join(d, "src", "payroll.ts"), "import { computeTax } from './tax';\nexport const net = (g: number) => g - computeTax(g);\n");
      await fs.writeFile(path.join(d, "src", "tax.ts"), "export function computeTax(g: number) { return g * 0.1; }\n");
      await fs.writeFile(path.join(d, "src", "report.ts"), "export const title = 'report';\n");
    },
    prompt: (d) => `Di folder ${path.join(d, "src")}, file mana yang MEMANGGIL fungsi computeTax (bukan yang mendefinisikannya)? Sebutkan nama filenya.`,
    check: async (_d, a) => /payroll\.ts/.test(a) },
  { id: "python-mean", area: "python",
    setup: async (d) => fs.writeFile(path.join(d, "sales.csv"), "date,amount\n2026-01-01,120\n2026-01-02,80\n2026-01-03,100\n2026-01-04,140\n"),
    prompt: (d) => `Hitung rata-rata kolom amount di ${path.join(d, "sales.csv")} dan jumlah barisnya (tanpa header).`,
    check: async (_d, a) => /\b110\b/.test(a) && /\b4\b/.test(a) },
  { id: "shell-count", area: "shell",
    setup: async (d) => { await fs.mkdir(path.join(d, "src"), { recursive: true }); for (const f of ["a.ts", "b.ts", "c.ts", "d.js"]) await fs.writeFile(path.join(d, "src", f), "x\n"); },
    prompt: (d) => `Pakai perintah shell untuk menghitung berapa file berekstensi .ts di folder ${path.join(d, "src")}. Sebutkan angkanya.`,
    check: async (_d, a) => /\b3\b/.test(a) },
  { id: "job", area: "jobs",
    setup: async () => undefined,
    prompt: (d) => `Jalankan sebagai background job (job_start, kind shell) perintah yang menulis angka 1 sampai 5, satu per baris, ke file ${path.join(d, "count.txt")}. Tunggu sampai selesai lalu konfirmasi.`,
    check: async (d) => (await read(d, "count.txt")).split(/\r?\n/).filter(Boolean).join(",") === "1,2,3,4,5" },
  { id: "bugfix", area: "coding",
    setup: async (d) => { // own package.json: the repo root is "type": "module", which would turn math.js into ESM
      await fs.writeFile(path.join(d, "package.json"), JSON.stringify({ type: "commonjs" }));
      await fs.writeFile(path.join(d, "math.js"), "function add(a, b) {\n  return a - b;\n}\nmodule.exports = { add };\n");
    },
    prompt: (d) => `Fungsi add di ${path.join(d, "math.js")} salah. Perbaiki, lalu jalankan node untuk memverifikasi bahwa add(2, 3) menghasilkan 5.`,
    check: async (d, a) => /return\s+a\s*\+\s*b/.test(await read(d, "math.js")) && /\b5\b/.test(a) },
  { id: "multi-step", area: "multi-step",
    setup: async (d) => fs.writeFile(path.join(d, "sales.csv"), "date,amount\n2026-01-01,120\n2026-01-02,80\n2026-01-03,100\n"),
    prompt: (d) => `Buat folder ${path.join(d, "report")} lalu tulis file summary.md di dalamnya berisi satu baris: "rows: N" dengan N jumlah baris data di ${path.join(d, "sales.csv")} (tanpa header).`,
    check: async (d) => /rows:\s*3\b/.test(await read(d, path.join("report", "summary.md"))) },
  { id: "web-read", area: "web",
    setup: async () => undefined,
    prompt: () => "Buka https://example.com dan sebutkan judul (heading) utama halamannya.",
    check: async (_d, a) => /example domain/i.test(a) },
];
