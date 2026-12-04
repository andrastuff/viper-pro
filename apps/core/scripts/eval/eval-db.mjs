import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { openSqliteDatabase } from "viper-engine";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../../..");
const require = createRequire(import.meta.url);

function toSqliteQuery(sql, params) {
  const bound = [];
  const text = sql.replace(/\$(\d+)/g, (_, n) => {
    bound.push(params[Number(n) - 1]);
    return "?";
  });
  return { text, bound };
}

export async function openEvalDb(env = process.env) {
  const driver = env.VIPER_DB_DRIVER?.trim() || (env.VIPER_DB_HOST?.trim() ? "postgres" : "sqlite");
  if (driver === "postgres") {
    const { Pool } = require("pg");
    const pool = new Pool({
      host: env.VIPER_DB_HOST,
      port: Number(env.VIPER_DB_PORT ?? 5432),
      database: env.VIPER_DB_NAME,
      user: env.VIPER_DB_USER,
      password: env.VIPER_DB_PASSWORD,
      ssl: env.VIPER_DB_SSL === "true" ? { rejectUnauthorized: false } : false,
    });
    return {
      dialect: "postgres",
      query: (sql, params = []) => pool.query(sql, params),
      end: () => pool.end(),
    };
  }
  const appRoot = env.VIPER_PRO_WORKSPACE_ROOT?.trim() ? path.resolve(env.VIPER_PRO_WORKSPACE_ROOT) : repoRoot;
  const dir = path.resolve(appRoot, env.VIPER_DB_DIR?.trim() || ".viper/db");
  const pool = await openSqliteDatabase({
    engine: path.join(dir, "engine.db"),
    pro: path.join(dir, "pro.db"),
  });
  return {
    dialect: "sqlite",
    query: (sql, params = []) => {
      const { text, bound } = toSqliteQuery(sql, params);
      return pool.query(text, bound);
    },
    end: () => pool.end(),
  };
}
