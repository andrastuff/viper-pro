import path from "node:path";
import { parseDatabaseConfig } from "viper-engine";
import { appRoot } from "./app-root.js";

type Env = Readonly<Record<string, string | undefined>>;

export function parseProDatabaseConfig(env: Env) {
  const driver = env.VIPER_DB_DRIVER?.trim() || (env.VIPER_DB_HOST?.trim() ? "postgres" : "sqlite");
  if (driver === "postgres") return { driver, config: parseDatabaseConfig(env) } as const;
  if (driver !== "sqlite") throw new Error("VIPER_DB_DRIVER must be sqlite or postgres");
  return { driver, directory: path.resolve(appRoot(env), env.VIPER_DB_DIR?.trim() || ".viper/db") } as const;
}

export type ProDatabaseConfig = ReturnType<typeof parseProDatabaseConfig>;
