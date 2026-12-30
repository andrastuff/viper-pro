import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { AnalystDatabase, analystDatabaseConfig } from "../src/analyst/database.ts";
import { ANALYST_TOOLS, decideAnalystTool, isAnalystActor, newAnalystActorId } from "../src/analyst/profile.ts";
import { isSecretColumn, readOnlySql } from "../src/analyst/sql-guard.ts";

const limits = { rows: 2, bytes: 10_000, timeoutMs: 1000 };
const config = { host: "db.internal", port: 3306, user: "viper_analyst", password: "hidden", database: "app" };

/** Minimal mysql2 connection: records statements and replays fields/rows or an error for the last one. */
function fakeConnect({ fields = [], rows = [], error } = {}) {
  const statements = [], options = [];
  let destroyed = 0;
  const connect = given => {
    options.push(given);
    const connection = new EventEmitter();
    connection.destroy = () => { destroyed++; };
    connection.query = (sql, callback) => {
      if (typeof sql === "string") { statements.push(sql); setImmediate(callback, null); return undefined; }
      statements.push(sql.sql);
      const query = new EventEmitter();
      setImmediate(() => {
        if (error) return query.emit("error", error);
        query.emit("fields", fields);
        for (const row of rows) query.emit("result", row);
        query.emit("end");
      });
      return query;
    };
    return connection;
  };
  return { connect, statements, options, destroyed: () => destroyed };
}

test("only analyst actors are locked, and every tool outside the list is refused", () => {
  assert.equal(isAnalystActor(newAnalystActorId()), true);
  for (const actor of [undefined, "", "owner", "analyst", "analyst-x"]) assert.equal(isAnalystActor(actor), false);
  for (const name of ANALYST_TOOLS) assert.equal(decideAnalystTool(name), "execute");
  for (const name of ["os_shell_exec", "os_file_read", "python_execute", "skill_execute", "conversation_search", "workspace_tool",
    "email_send", "job_start", "agent_spawn", "", "toString"]) assert.equal(decideAnalystTool(name), "reject", name);
});

test("the guard accepts reads and refuses writes, stacked statements and server functions", () => {
  for (const sql of ["SELECT 1", "select * from a;", "WITH x AS (SELECT 1) SELECT * FROM x", "(SELECT 1) UNION (SELECT 2)",
    "SELECT 'delete; into' AS note", "SELECT 1 -- sleep(1)\n", "SELECT updated_at FROM t WHERE name = 'it''s'"]) assert.doesNotThrow(() => readOnlySql(sql), sql);
  for (const sql of ["", "UPDATE a SET b=1", "DELETE FROM a", "SELECT 1; DROP TABLE a", "SELECT 1 INTO OUTFILE '/tmp/x'", "SELECT LOAD_FILE('/etc/passwd')",
    "SELECT SLEEP(10)", "SELECT /*!50000 1 */", "SELECT * FROM a FOR UPDATE", "SELECT @@datadir", "SET GLOBAL x=1", "SELECT 'open", "CALL p()"]) {
    assert.throws(() => readOnlySql(sql), /Query refused/, sql);
  }
});

test("secret columns are recognised without hiding ordinary ones", () => {
  for (const name of ["password", "user_password", "pin", "pin_hash", "remember_token", "accessToken", "api_key", "otp_code"]) assert.equal(isSecretColumn(name), true, name);
  for (const name of ["nik", "account_number", "salary", "shipping", "opinion", "spinner", undefined]) assert.equal(isSecretColumn(name), false, String(name));
});

test("queries run in a read-only transaction, stop at the row limit and always close", async () => {
  const fake = fakeConnect({ fields: [{ name: "id" }, { name: "x", orgName: "password" }], rows: [[1, "a"], [2, "b"], [3, "c"]] });
  const result = await new AnalystDatabase(config, fake.connect).query("SELECT id, password AS x FROM users", limits);
  assert.deepEqual(result, { columns: ["id"], rows: [[1], [2]], truncated: true, hiddenColumns: ["x"] });
  assert.match(fake.statements[0], /max_execution_time = 1000/);
  assert.equal(fake.statements[1], "START TRANSACTION READ ONLY");
  assert.equal(fake.options[0].multipleStatements, false);
  assert.ok(fake.destroyed() >= 1);
});

test("a refused query never connects", async () => {
  const fake = fakeConnect();
  assert.throws(() => new AnalystDatabase(config, fake.connect).query("DROP TABLE a", limits), /Query refused/);
  assert.equal(fake.options.length, 0);
});

test("SQL mistakes are explained, connection problems do not reveal the host or account", async () => {
  const run = error => new AnalystDatabase(config, fakeConnect({ error }).connect).query("SELECT 1", limits);
  await assert.rejects(run(Object.assign(new Error("Unknown column 'foo'"), { sqlState: "42S22", code: "ER_BAD_FIELD_ERROR" })), e => /Unknown column 'foo'/.test(e.detail));
  await assert.rejects(run(Object.assign(new Error("connect ECONNREFUSED db.internal"), { code: "ECONNREFUSED" })), e => /ECONNREFUSED/.test(e.detail) && !/db\.internal/.test(e.detail));
  await assert.rejects(run(Object.assign(new Error("SELECT command denied to user 'viper_analyst'@'10.0.0.1' for table 'x'"), { sqlState: "42000" })), e => !/viper_analyst|10\.0/.test(e.detail));
});

test("configuration is optional but never half applied", () => {
  assert.equal(analystDatabaseConfig({}), undefined);
  assert.throws(() => analystDatabaseConfig({ VIPER_ANALYST_DB_HOST: "h" }), /VIPER_ANALYST_DB_USER/);
  assert.equal(analystDatabaseConfig({ VIPER_ANALYST_DB_HOST: "h", VIPER_ANALYST_DB_USER: "u", VIPER_ANALYST_DB_PASSWORD: "p", VIPER_ANALYST_DB_NAME: "d" }).port, 3306);
});
