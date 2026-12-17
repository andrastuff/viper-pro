// BUKTI E2E sisi CORE: apakah startOsMcpHttpServer benar-benar mengirim progress heartbeat
// sementara sebuah tool masih berjalan? Dan apakah klien menerimanya?
//
// Yang diuji adalah server sungguhan (bukan tiruan): rute HTTP, transport streamable, handler tool,
// dan heartbeat-nya. Klien memakai SDK resmi dengan onprogress, sama seperti engine memanggilnya.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { startOsMcpHttpServer } from "../../src/server/os-mcp-server.js";

const WATCH_MS = Number(process.env.WATCH_MS ?? 25_000);
const SLEEP_S = Number(process.env.SLEEP_S ?? 25);

const server = await startOsMcpHttpServer(0, "127.0.0.1", {
  workspaceRoot: process.cwd(),
  requireDocker: false,
});

const client = new Client({ name: "core-heartbeat-prover", version: "1.0.0" }, { capabilities: {} });
const transport = new StreamableHTTPClientTransport(new URL(server.url), {
  requestInit: { headers: { authorization: `Bearer ${server.accessToken}` } },
});
await client.connect(transport);

const list = await client.listTools();
const shell = list.tools.find(tool => tool.name === "os_shell_exec");
if (shell === undefined) {
  console.log("GAGAL: os_shell_exec tidak ada di katalog", list.tools.map(t => t.name).join(","));
  await client.close();
  await server.close();
  process.exit(1);
}

let progressCount = 0;
let firstProgressAt;
const started = Date.now();

// Perintah yang diam 25 detik: cukup untuk melewati beberapa interval heartbeat (15 s).
const call = client.callTool(
  { name: "os_shell_exec", arguments: { command: `sleep ${SLEEP_S} && echo done`, timeoutMs: (SLEEP_S + 60) * 1000 } },
  undefined,
  {
    timeout: (SLEEP_S + 120) * 1000,
    resetTimeoutOnProgress: true,
    onprogress: () => {
      progressCount += 1;
      firstProgressAt ??= Date.now() - started;
    },
  },
);

const result = await call;
const totalS = Math.round((Date.now() - started) / 1000);

console.log(`\nselesai dalam ${totalS}s`);
console.log(`progress notification diterima klien: ${progressCount}`);
console.log(`progress pertama pada: ${firstProgressAt === undefined ? "TIDAK ADA" : `${Math.round(firstProgressAt / 1000)}s`}`);
console.log(`hasil: ${JSON.stringify(result).slice(0, 200)}`);

console.log("\n=== VERDICT CORE ===");
if (progressCount > 0 && totalS >= SLEEP_S - 5) {
  console.log("TERBUKTI: server core mengirim progress selama tool berjalan, diterima klien.");
} else if (progressCount === 0) {
  console.log("GAGAL: tidak ada progress sama sekali -> jalur heartbeat tidak aktif.");
} else {
  console.log(`GAGAL: progress ada (${progressCount}) tapi durasi hanya ${totalS}s -> tidak representatif.`);
}

await client.close();
await server.close();
process.exit(progressCount > 0 ? 0 : 1);
