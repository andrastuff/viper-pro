// EKSPERIMEN TERKONTROL: buktikan bahwa bodyTimeout undici (300 detik) membunuh tool yang
// diam >5 menit, dan bahwa dispatcher dengan bodyTimeout lebih besar menyembuhkannya.
//
// Kenapa ini penting: engine menjanjikan requestTimeoutMs 600.000 ms (10 menit), tapi angka itu
// TIDAK PERNAH tercapai karena undici memotong lebih dulu di 300.000 ms. Data produksi menunjukkan
// 79% percobaan tool di jendela 290-310s berakhir 'unknown' (0 dari 7 percobaan di 200-290s).
//
// Dijalankan dari apps/core supaya 'undici' (7.30.2, dependensi transitif) bisa diresolusi.
import { createServer } from "node:http";
import { Agent, request } from "undici";

const SILENT_MS = Number(process.env.SILENT_MS ?? 330_000); // server diam 5,5 menit
const HARD_STOP_MS = 420_000;

// Server: kirim header + sedikit data, lalu DIAM (mensimulasikan tool lambat tanpa progres).
const server = createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/plain" });
  if (req.method === "POST") req.resume();
  res.write("start\n");
  setTimeout(() => { res.end("done\n"); }, SILENT_MS);
});

await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${server.address().port}/tool`;
console.log(`server diam di ${url} selama ${SILENT_MS / 1000}s`);
console.log(`batas keras eksperimen: ${HARD_STOP_MS / 1000}s`);
console.log(`bodyTimeout bawaan undici: 300s (client.js:262)\n`);

async function arm(name, run, limitMs) {
  const started = Date.now();
  let outcome;
  try {
    const result = await Promise.race([
      run(),
      new Promise((_, reject) => setTimeout(() => reject(new Error("HARD_STOP")), limitMs)),
    ]);
    outcome = { ok: true, detail: String(result).trim().slice(0, 40) };
  } catch (error) {
    outcome = { ok: false, detail: error.code ?? error.message ?? String(error) };
  }
  const elapsed = Math.round((Date.now() - started) / 1000);
  console.log(`[${name}] ${elapsed}s -> ${outcome.ok ? "SELAMAT" : "MATI"} (${outcome.detail})`);
  return { name, elapsed, ...outcome };
}

// ARM 1: fetch global, seperti SDK MCP tanpa opsi fetch khusus -> pakai bodyTimeout bawaan undici.
const globalFetch = () => fetch(url, { method: "POST", body: "{}" }).then(r => r.text());

// ARM 2: dispatcher bodyTimeout=0 (tanpa batas) > durasi diam server.
const withCustomTimeout = async () => {
  const agent = new Agent({ bodyTimeout: 0, headersTimeout: 0 });
  try {
    const { body } = await request(url, { method: "POST", body: "{}", dispatcher: agent });
    return await body.text();
  } finally { await agent.close(); }
};

const results = await Promise.all([
  arm("undici-default", globalFetch, HARD_STOP_MS),
  arm("dispatcher-bodyTimeout-0", withCustomTimeout, HARD_STOP_MS),
]);

console.log("\n=== KESIMPULAN ===");
const [d, c] = results;
if (!d.ok && d.elapsed >= 295 && d.elapsed <= 320)
  console.log(`TERBUKTI: jalur default mati di ${d.elapsed}s (${d.detail}) = bodyTimeout 300s undici.`);
else console.log(`default: ${d.ok ? "SELAMAT" : "MATI"} di ${d.elapsed}s (${d.detail})`);
if (c.ok) console.log(`TERBUKTI: dispatcher bodyTimeout lebih besar SELAMAT di ${c.elapsed}s.`);
else console.log(`pembanding: MATI di ${c.elapsed}s (${c.detail})`);

server.closeAllConnections?.();
server.close();
process.exit(0);
