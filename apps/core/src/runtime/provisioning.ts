import { osConnectionId, osServerId } from "./connection-scope.js";

export interface QueryableDb {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[]; rowCount: number | null }>;
}

export async function ensureOsMcpServer(
  db: QueryableDb,
  appId: string,
  serverUrl: string,
  tenantId?: string,
): Promise<void> {
  const serverId = osServerId({ appId, ...(tenantId ? { tenantId } : {}) });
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
): Promise<string> {
  const scope = { actorId, appId, ...(tenantId ? { tenantId } : {}) };
  const serverId = osServerId(scope);
  const connId = osConnectionId(scope);

  await db.query(
    `INSERT INTO viper_engine.mcp_connections (id, actor_id, app_id, tenant_key, server_id, auth_state)
     VALUES ($1, $2, $3, $4, $5, 'ready')
     ON CONFLICT (id) DO UPDATE SET
       auth_state = 'ready',
       revision = viper_engine.mcp_connections.revision + 1,
       updated_at = now()
     WHERE viper_engine.mcp_connections.auth_state != 'ready'`,
    [connId, actorId, appId, tenantId ?? "", serverId],
  );

  return connId;
}
