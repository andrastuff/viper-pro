import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import { ENV_FILE, ROOT, LaunchError, run } from "./launch.mjs";

const KEYS = ["VIPER_DB_DRIVER", "VIPER_DB_HOST", "VIPER_DB_PORT", "VIPER_DB_NAME",
  "VIPER_DB_USER", "VIPER_DB_PASSWORD", "VIPER_DB_SSL"];

export function databaseDriver(env) {
  return env.VIPER_DB_DRIVER?.trim() || (env.VIPER_DB_HOST?.trim() ? "postgres" : "");
}

export function requireDatabaseDriver(driver) {
  if (driver === "postgres" || driver === "sqlite") return;
  throw new LaunchError("VIPER_DB_DRIVER must be sqlite or postgres.");
}

export function postgresSettings(body) {
  const host = field(body?.host, 255);
  const port = field(body?.port, 5);
  const database = field(body?.database, 63);
  const user = field(body?.user, 128);
  const password = field(body?.password, 2048, false);
  if (!/^[a-z0-9.:_-]+$/i.test(host) || !/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535
    || !/^[a-z_][a-z0-9_]{0,62}$/.test(database) || !user || typeof body.ssl !== "boolean") {
    throw new LaunchError("Periksa host, port (1–65535), nama database, dan username. Nama database memakai huruf kecil, angka, dan garis bawah.");
  }
  return { VIPER_DB_DRIVER: "postgres", VIPER_DB_HOST: host, VIPER_DB_PORT: port,
    VIPER_DB_NAME: database, VIPER_DB_USER: user, VIPER_DB_PASSWORD: password, VIPER_DB_SSL: String(body.ssl) };
}

function field(value, max, trim = true) {
  if (typeof value !== "string" || value.length > max || /[\r\n\0]/.test(value)) {
    throw new LaunchError("Isian PostgreSQL tidak valid.");
  }
  return trim ? value.trim() : value;
}

function envAssignment(key, value) {
  for (const quote of ['"', "'", String.fromCharCode(96), ""]) {
    const line = `${key}=${quote}${value}${quote}`;
    if (parseEnv(line)[key] === value) return line;
  }
  throw new LaunchError("Nilai konfigurasi mengandung kombinasi karakter yang tidak dapat disimpan di .env.");
}

export function prepareDatabaseWrite(settings) {
  if (KEYS.some(key => process.env[key] !== undefined)) {
    throw new LaunchError("Environment sistem sudah menetapkan konfigurasi database. Atur database dari environment tersebut.");
  }
  const previous = fs.readFileSync(ENV_FILE, "utf8");
  if (databaseDriver(parseEnv(previous))) throw new LaunchError("Database sudah dikonfigurasi. Jalankan ulang launcher.");
  const keys = KEYS.filter(key => settings[key] !== undefined);
  const lines = keys.map(key => envAssignment(key, settings[key])).join("\n");
  const next = `${previous.trimEnd()}\n\n# Database selected during Viper Pro setup\n${lines}\n`;
  if (keys.some(key => parseEnv(next)[key] !== settings[key])) throw new LaunchError("Konfigurasi database tidak dapat disimpan di .env.");
  return () => {
    if (fs.readFileSync(ENV_FILE, "utf8") !== previous) {
      throw new LaunchError(".env berubah selama setup. Coba kembali untuk memakai konfigurasi terbaru.");
    }
    const temporary = `${ENV_FILE}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, next, { mode: 0o600, flag: "wx" });
      fs.renameSync(temporary, ENV_FILE);
    } finally { fs.rmSync(temporary, { force: true }); }
  };
}

export function postgresClient(env) {
  const { Client } = createRequire(path.join(ROOT, "apps", "core", "package.json"))("pg");
  return new Client({ host: env.VIPER_DB_HOST, port: Number(env.VIPER_DB_PORT || 5432),
    database: env.VIPER_DB_NAME, user: env.VIPER_DB_USER, password: env.VIPER_DB_PASSWORD ?? "",
    ssl: env.VIPER_DB_SSL === "true" ? { rejectUnauthorized: true } : undefined,
    connectionTimeoutMillis: 5000, query_timeout: 5000 });
}

export async function testPostgres(settings) {
  const client = postgresClient(settings);
  try {
    await client.connect();
    await client.query("SELECT 1");
  } catch (error) {
    const messages = new Map([
      ["3D000", "Database belum ada. Buat database di PostgreSQL lalu tes kembali."],
      ["28P01", "Username atau password PostgreSQL tidak cocok."],
      ["28000", "PostgreSQL menolak autentikasi. Periksa username dan izin koneksi."],
      ["42501", "Akun PostgreSQL tidak diizinkan mengakses database ini."],
      ["CERT_HAS_EXPIRED", "Sertifikat TLS PostgreSQL kedaluwarsa."],
      ["SELF_SIGNED_CERT_IN_CHAIN", "Sertifikat TLS PostgreSQL tidak dipercaya oleh Node.js."],
      ["DEPTH_ZERO_SELF_SIGNED_CERT", "Sertifikat TLS PostgreSQL tidak dipercaya oleh Node.js."],
      ["ERR_TLS_CERT_ALTNAME_INVALID", "Nama host tidak cocok dengan sertifikat TLS PostgreSQL."],
    ]);
    throw new LaunchError(messages.get(error.code) ?? "Koneksi PostgreSQL gagal. Periksa host, port, layanan, dan pengaturan TLS.");
  } finally { await client.end().catch(() => {}); }
}

export function migrateDatabase(env = process.env) {
  return run("npm", ["--prefix", "apps/core", "run", "db:migrate", "--silent"], { env });
}
