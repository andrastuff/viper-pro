import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { LaunchError } from "./launch.mjs";
import { migrateDatabase, postgresSettings, prepareDatabaseWrite, testPostgres } from "./database-config.mjs";

const html = fs.readFileSync(new URL("./database-wizard.html", import.meta.url));
const script = fs.readFileSync(new URL("./database-wizard-client.js", import.meta.url));
const digest = (settings) => createHash("sha256").update(JSON.stringify(settings)).digest("hex");

export async function startDatabaseWizard() {
  const token = randomBytes(32).toString("hex");
  const selection = Promise.withResolvers();
  const state = { busy: false, tested: null, selected: false, next: null };
  const server = http.createServer((req, res) => {
    void handle(req, res, { origin, token, state, selected: selection.resolve }).catch(() => {
      if (!res.headersSent) json(res, 400, { message: "Permintaan setup tidak valid." });
      else res.end();
    });
  });
  server.requestTimeout = 10_000;
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    url: `${origin}/#setup=${token}`,
    selected: selection.promise,
    finish(next) {
      state.next = next;
      setTimeout(() => { server.close(); }, 60_000).unref();
    },
  };
}

async function handle(req, res, { origin, token, state, selected }) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  if (`http://${req.headers.host}` !== origin) return json(res, 403, {});
  if (req.method === "GET" && req.url === "/") return asset(res, "text/html", html);
  if (req.method === "GET" && req.url === "/setup.js") return asset(res, "application/javascript", script);
  if (req.headers.authorization !== `Bearer ${token}`) return json(res, 403, { message: "Buka kembali tautan dari terminal Viper." });
  if (req.method === "GET" && req.url === "/status") return json(res, 200, { selected: state.selected, next: state.next });
  if (req.method !== "POST" || !["/test", "/apply", "/sqlite"].includes(req.url)) return json(res, 404, {});
  if (req.headers.origin !== origin || req.headers["content-type"] !== "application/json") return json(res, 403, {});
  if (state.selected || state.busy) return json(res, 409, { message: "Setup database sedang berjalan atau sudah selesai." });
  state.busy = true;
  try {
    const body = await readBody(req);
    const settings = req.url === "/sqlite" ? { VIPER_DB_DRIVER: "sqlite" } : postgresSettings(body);
    if (req.url === "/test") {
      state.tested = null;
      await testPostgres(settings);
      state.tested = digest(settings);
    } else {
      await apply(settings, state);
    }
    json(res, 200, { ok: true });
    if (state.selected) selected();
  } catch (error) {
    json(res, 400, { message: error instanceof LaunchError ? error.message : "Setup database gagal. Periksa terminal Viper." });
  } finally {
    state.busy = false;
  }
}

async function apply(settings, state) {
  const postgres = settings.VIPER_DB_DRIVER === "postgres";
  if (postgres && state.tested !== digest(settings)) throw new LaunchError("Tes koneksi dengan isian ini terlebih dahulu.");
  const save = prepareDatabaseWrite(settings);
  if (postgres) await testPostgres(settings);
  try {
    await migrateDatabase({ ...process.env, ...settings });
  } catch {
    throw new LaunchError(postgres ? "Migrasi gagal. Periksa izin pembuatan skema dan lihat terminal Viper."
      : "Penyimpanan SQLite gagal disiapkan. Periksa izin direktori data dan lihat terminal Viper.");
  }
  save();
  state.selected = true;
  state.tested = null;
}

function asset(res, type, content) {
  res.setHeader("Content-Type", `${type}; charset=utf-8`);
  res.end(content);
}

function json(res, status, body) {
  res.statusCode = status;
  asset(res, "application/json", JSON.stringify(body));
}

async function readBody(req) {
  let body = "";
  req.setEncoding("utf8");
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 8192) throw new LaunchError("Isian PostgreSQL terlalu panjang.");
  }
  return JSON.parse(body);
}
