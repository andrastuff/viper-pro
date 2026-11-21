import { randomUUID } from "node:crypto";

export interface QueryableDb {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[]; rowCount: number | null }>;
}

const DEFAULT_TENANT = "";

export async function ensureOsMcpServer(
  db: QueryableDb,
  appId: string,
  serverUrl: string,
): Promise<void> {
  const serverId = "server-os";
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
    [serverId, appId, DEFAULT_TENANT, serverUrl],
  );
}

export async function ensureOsConnectionForActor(
  db: QueryableDb,
  actorId: string,
  appId: string,
): Promise<string> {
  const serverId = "server-os";
  const connId = `conn-os-${actorId}`;

  await db.query(
    `INSERT INTO viper_engine.mcp_connections (id, actor_id, app_id, tenant_key, server_id, auth_state)
     VALUES ($1, $2, $3, $4, $5, 'ready')
     ON CONFLICT (id) DO UPDATE SET
       auth_state = 'ready',
       revision = viper_engine.mcp_connections.revision + 1,
       updated_at = now()
     WHERE viper_engine.mcp_connections.auth_state != 'ready'`,
    [connId, actorId, appId, DEFAULT_TENANT, serverId],
  );

  return connId;
}
