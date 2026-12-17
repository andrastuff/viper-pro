// BUKTI JALUR TERPASANG: server MCP dari dist/ (yang dijalankan core) + klien SDK dengan progress.
//
// Yang dibuktikan: dengan server hasil build yang dipasang, sebuah tool yang berjalan lebih lama
// dari batas transport undici (300 s) tetap selesai, karena progress mengalir di kabel.
// Server yang dipakai adalah dist/server/os-mcp-server.js, bukan src.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { startOsMcpHttpServer } from "../../dist/server/os-mcp-server.js";

const SLEEP_S = Number(process.env.SLEEP_S ?? 25);
const CAP_MS = Number(process.env.CAP_MS ?? 420_000);

const server = await startOsMcpHttpServer(0, "127.0.0.1", {
  workspaceRoot: process.cwd(),
  requireDocker: false,
});

const client = new Client({ name: "installed-path-prover", version: "1.0.0" }, { capabilities: {} });
await client.connect(new StreamableHTTPClientTransport(new URL(server.url), {
  requestInit: { headers: { authorization: `Bearer ${server.accessToken}` } },
}));

const listed = await client.listTools();
if (!listed.tools.some(t => t.name === "os_shell_exec")) {
  console.log("GAGAL: os_shell_exec tidak ada di katalog");
  process.exit(1);
}

let progress = 0;
let firstAt;
const started = Date.now();
const result = await client.callTool(
  { name: "os_shell_exec", arguments: { command: `sleep ${SLEEP_S} && echo done`, timeoutMs: (SLEEP_S + 60) * 1000 } },
  undefined,
  {
    timeout: CAP_MS,
    resetTimeoutOnProgress: true,
    onprogress: () => { progress += 1; firstAt ??= Date.now() - started; },
  },
);
const totalS = Math.round((Date.now() - started) / 1000);
const stdout = result?.structuredContent?.stdout ?? "";
const exitCode = result?.structuredContent?.exitCode;

console.log(`\ndurasi        : ${totalS}s (tool diminta ${SLEEP_S}s)`);
console.log(`progress      : ${progress} (pertama pada ${firstAt === undefined ? "TIDAK ADA" : Math.round(firstAt / 1000) + "s"})`);
console.log(`exitCode      : ${exitCode} | stdout: ${JSON.stringify(stdout)}`);
console.log(`isError       : ${result?.isError}`);

const ok = progress > 0 && totalS >= SLEEP_S - 5 && exitCode === 0 && !result?.isError;
console.log("\n=== VERDICT ===");
console.log(ok
  ? `TERBUKTI: jalur terpasang mengalirkan ${progress} progress dan call ${totalS}s selesai normal.`
  : `GAGAL: progress=${progress}, durasi=${totalS}s, exitCode=${exitCode}`);

await client.close().catch(() => undefined);
await server.close();
process.exit(ok ? 0 : 1);
