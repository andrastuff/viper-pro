import { createConnection, type Connection, type ConnectionOptions } from "mysql2";
import { DetailedToolError } from "../tools/os/tool-error.js";
import { isSecretColumn, readOnlySql } from "./sql-guard.js";

export interface AnalystDatabaseConfig {
  readonly host: string; readonly port: number; readonly user: string; readonly password: string; readonly database: string;
}
export type Cell = string | number | boolean | null;
export interface QueryResult { readonly columns: string[]; readonly rows: Cell[][]; readonly truncated: boolean; readonly hiddenColumns: string[] }
export interface QueryLimits { readonly rows: number; readonly bytes: number; readonly timeoutMs: number }
interface Column { readonly name: string; readonly orgName?: string; readonly columnType?: number }
export type Connect = (options: ConnectionOptions) => Connection;

const MAX_CELL = 2000;
const NAMES = ["HOST", "USER", "PASSWORD", "NAME"] as const;

/** Undefined when nothing is configured; a partial configuration is an operator mistake and is reported by name. */
export function analystDatabaseConfig(env: NodeJS.ProcessEnv = process.env): AnalystDatabaseConfig | undefined {
  const values = NAMES.map(name => env[`VIPER_ANALYST_DB_${name}`]?.trim() ?? "");
  if (values.every(value => !value)) return undefined;
  const missing = NAMES.filter((_, index) => !values[index]);
  if (missing.length) throw new Error(`Analyst database configuration is incomplete: VIPER_ANALYST_DB_${missing.join(", VIPER_ANALYST_DB_")}`);
  const [host, user, password, database] = values as [string, string, string, string];
  return { host, port: databasePort(env.VIPER_ANALYST_DB_PORT), user, password, database };
}
function databasePort(value: string | undefined): number {
  const port = Number(value?.trim() || "3306");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("VIPER_ANALYST_DB_PORT is invalid");
  return port;
}

/** DECIMAL arrives as text. It becomes a number only when a double holds every digit (15), so amounts stay exact. */
const DECIMAL_TYPES = new Set([0, 246]);
function decimal(value: unknown, type: number | undefined): number | undefined {
  if (type === undefined || !DECIMAL_TYPES.has(type) || typeof value !== "string") return undefined;
  return value.replace(/\D/g, "").length <= 15 ? Number(value) : undefined;
}

function cell(value: unknown): Cell {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Buffer.isBuffer(value)) return `[binary ${value.length} bytes]`;
  const text = typeof value === "string" ? value : typeof value === "object" ? JSON.stringify(value) : String(value);
  return text.length > MAX_CELL ? `${text.slice(0, MAX_CELL)}...` : text;
}

/** MySQL's own message helps the model fix its SQL; connection errors must not expose the host or account. */
function queryFailure(error: unknown): Error {
  const { sqlState, message, code } = error as { sqlState?: string; message?: string; code?: string };
  if (sqlState && !sqlState.startsWith("28") && !sqlState.startsWith("08")) return new DetailedToolError("Query failed", String(message).replace(/'[^']*'@'[^']*'/g, "the analyst account").slice(0, 500));
  return new DetailedToolError("Analyst database unavailable", `The analyst database could not be used (${code ?? "unknown"}). Ask the operator to check it.`);
}

export class AnalystDatabase {
  constructor(private readonly config: AnalystDatabaseConfig, private readonly connect: Connect = createConnection) {}

  query(sql: string, limits: QueryLimits): Promise<QueryResult> { return this.run(readOnlySql(sql), [], limits); }

  /** Tables, or the columns of one table; only what the analyst account was granted is visible in information_schema. */
  schema(table: string | undefined, limits: QueryLimits): Promise<QueryResult> {
    if (table === undefined) return this.run(`SELECT table_name AS name, table_type AS type, table_rows AS approx_rows, table_comment AS comment
      FROM information_schema.tables WHERE table_schema = ? ORDER BY table_name`, [this.config.database], limits);
    return this.run(`SELECT column_name AS name, column_type AS type, is_nullable AS nullable, column_key AS key_type, column_comment AS comment
      FROM information_schema.columns WHERE table_schema = ? AND table_name = ? ORDER BY ordinal_position`, [this.config.database, table], limits);
  }

  private async run(sql: string, values: string[], limits: QueryLimits): Promise<QueryResult> {
    const connection = this.connect({ ...this.config, connectTimeout: 10_000, multipleStatements: false, dateStrings: true,
      supportBigNumbers: true, bigNumberStrings: false, flags: ["-LOCAL_FILES"] });
    connection.on("error", () => undefined); // a dropped socket also fails the pending query below
    const timer = setTimeout(() => connection.destroy(), limits.timeoutMs + 15_000);
    try {
      await limitTime(connection, Math.trunc(limits.timeoutMs));
      await command(connection, "START TRANSACTION READ ONLY");
      return await collect(connection, sql, values, limits);
    } catch (error) { throw error instanceof DetailedToolError ? error : queryFailure(error); }
    finally { clearTimeout(timer); connection.destroy(); }
  }
}

function command(connection: Connection, sql: string): Promise<void> {
  return new Promise((resolve, reject) => { connection.query(sql, error => error ? reject(error) : resolve()); });
}

/** The server's own time limit. MariaDB has no max_execution_time (error 1193); its limit is in seconds. */
async function limitTime(connection: Connection, ms: number): Promise<void> {
  try { await command(connection, `SET SESSION max_execution_time = ${ms}`); }
  catch (error) {
    if ((error as { errno?: number }).errno !== 1193) throw error;
    await command(connection, `SET SESSION max_statement_time = ${ms / 1000}`);
  }
}

/** Rows are streamed and the connection is dropped at the limit, so a huge table never fills this process. */
function collect(connection: Connection, sql: string, values: string[], limits: QueryLimits): Promise<QueryResult> {
  return new Promise((resolve, reject) => {
    let columns: Column[] = [], bytes = 0, done = false;
    const rows: Cell[][] = [];
    const finish = (truncated: boolean) => { if (!done) { done = true; resolve(shape(columns, rows, truncated)); } };
    const query = connection.query({ sql, values, rowsAsArray: true });
    query.on("fields", (fields: Column[]) => { columns = fields ?? []; });
    query.on("error", (error: unknown) => { if (!done) { done = true; reject(error); } });
    query.on("result", (row: unknown) => {
      if (done || !Array.isArray(row)) return;
      const next = row.map((value, i) => decimal(value, columns[i]?.columnType) ?? cell(value));
      bytes += Buffer.byteLength(JSON.stringify(next));
      if (rows.length >= limits.rows || bytes > limits.bytes) { finish(true); connection.destroy(); return; }
      rows.push(next);
    });
    query.on("end", () => finish(false));
    connection.once("end", () => { if (!done) { done = true; reject(Object.assign(new Error("closed"), { code: "CONNECTION_CLOSED" })); } });
  });
}

function shape(columns: readonly Column[], rows: Cell[][], truncated: boolean): QueryResult {
  const keep = columns.map(column => !isSecretColumn(column.orgName) && !isSecretColumn(column.name));
  return { columns: columns.filter((_, i) => keep[i]).map(column => column.name), truncated,
    hiddenColumns: columns.filter((_, i) => !keep[i]).map(column => column.name),
    rows: keep.every(Boolean) ? rows : rows.map(row => row.filter((_, i) => keep[i])) };
}
