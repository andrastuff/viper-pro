import { osConnectionId, osServerId } from "./connection-scope.js";
import { isSqlite } from "./database.js";

export interface QueryableDb {
  query(text: string, values?: unknown[]): Promise<{ rows: readonly unknown[]; rowCount: number | null }>;
}

export async function ensureOsMcpServer(
  db: QueryableDb,
  appId: string,
  serverUrl: string,
  tenantId?: string,
  id?: string,
): Promise<void> {
  const serverId = id ?? osServerId({ appId, ...(tenantId ? { tenantId } : {}) });
  if (isSqlite(db)) {
    const at = Date.now();
    await db.query(`INSERT INTO viper_engine.mcp_servers (id, app_id, tenant_key, transport, endpoint_ref, created_at_ms, updated_at_ms)
      VALUES (?, ?, ?, 'streamable_http', ?, ?, ?) ON CONFLICT (id) DO UPDATE SET endpoint_ref = excluded.endpoint_ref,
      enabled = 1, revision = mcp_servers.revision + 1, updated_at_ms = excluded.updated_at_ms
      WHERE mcp_servers.endpoint_ref IS NOT excluded.endpoint_ref OR mcp_servers.enabled <> 1`,
    [serverId, appId, tenantId ?? "", serverUrl, at, at]);
    return;
  }
  await db.query(
    `INSERT INTO viper_engine.mcp_servers (id, app_id, tenant_key, transport, endpoint_ref)
     VALUES ($1, $2, $3, 'streamable_http', $4)
     ON CONFLICT (id) DO UPDATE SET
       endpoint_ref = EXCLUDED.endpoint_ref,
       enabled = true,
       revision = viper_engine.mcp_servers.revision + 1,
       updated_at = now()
     WHERE viper_engine.mcp_servers.endpoint_ref IS DISTINCT FROM EXCLUDED.endpoint_ref
        OR NOT viper_engine.mcp_servers.enabled`,
    [serverId, appId, tenantId ?? "", serverUrl],
  );
}

export async function ensureOsConnectionForActor(
  db: QueryableDb,
  actorId: string,
  appId: string,
  tenantId?: string,
  external?: { serverId: string; connectionId: string },
): Promise<string> {
  const scope = { actorId, appId, ...(tenantId ? { tenantId } : {}) };
  const serverId = external?.serverId ?? osServerId(scope);
  const connId = external?.connectionId ?? osConnectionId(scope);

  if (isSqlite(db)) {
    const at = Date.now();
    await db.query(`INSERT INTO viper_engine.mcp_connections (id, actor_id, app_id, tenant_key, server_id, auth_state, created_at_ms, updated_at_ms)
      VALUES (?, ?, ?, ?, ?, 'ready', ?, ?) ON CONFLICT (id) DO UPDATE SET auth_state = 'ready', revoked_at_ms = NULL,
      revision = mcp_connections.revision + 1, updated_at_ms = excluded.updated_at_ms
      WHERE mcp_connections.auth_state <> 'ready'`, [connId, actorId, appId, tenantId ?? "", serverId, at, at]);
    return connId;
  }

  await db.query(
    `INSERT INTO viper_engine.mcp_connections (id, actor_id, app_id, tenant_key, server_id, auth_state)
     VALUES ($1, $2, $3, $4, $5, 'ready')
     ON CONFLICT (id) DO UPDATE SET
       auth_state = 'ready',
       revoked_at = NULL,
       revision = viper_engine.mcp_connections.revision + 1,
       updated_at = now()
     WHERE viper_engine.mcp_connections.auth_state != 'ready'`,
    [connId, actorId, appId, tenantId ?? "", serverId],
  );

  return connId;
}

function touchSqliteRevision(db: QueryableDb, actorId?: string, appId = "", tenantId = "") {
  const at = Date.now();
  if (actorId) {
    return db.query(
      `UPDATE viper_engine.mcp_connections SET revision = revision + 1, updated_at_ms = ?
       WHERE actor_id = ? AND app_id = ? AND tenant_key = ?`,
      [at, actorId, appId, tenantId],
    );
  }
  return db.query(`UPDATE viper_engine.mcp_connections SET revision = revision + 1, updated_at_ms = ?`, [at]);
}

function touchPostgresRevision(db: QueryableDb, actorId?: string, appId = "", tenantId = "") {
  if (actorId) {
    return db.query(
      `UPDATE viper_engine.mcp_connections SET revision = revision + 1, updated_at = now()
       WHERE actor_id = $1 AND app_id = $2 AND tenant_key = $3`,
      [actorId, appId, tenantId],
    );
  }
  return db.query(`UPDATE viper_engine.mcp_connections SET revision = revision + 1, updated_at = now()`, []);
}

/** Hot-reload signal: increments revision in mcp_connections so the engine reconnects and re-discovers tools. */
export async function touchConnectionRevision(
  db: QueryableDb,
  actorId?: string,
  appId = "",
  tenantId = "",
): Promise<number> {
  const res = isSqlite(db)
    ? await touchSqliteRevision(db, actorId, appId, tenantId)
    : await touchPostgresRevision(db, actorId, appId, tenantId);
  return res.rowCount ?? 0;
}
