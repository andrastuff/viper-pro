import {
  assertSchemaReady,
  createConfiguredModelBinding,
  createDatabasePool,
  parseConfiguredModelConfig,
  parseDatabaseConfig,
  runEffortFromDatabase,
  runEngineHostUntilSignal,
  startEngineHost,
} from "viper-engine";
import { parseAppConfig } from "./config/env.js";
import { createProEngineAdapters, createProHttpOptions } from "./runtime/engine-options.js";
import { createProAuthenticator } from "./runtime/identity.js";
import { ensureOsConnectionForActor, ensureOsMcpServer } from "./runtime/provisioning.js";
import { startOsMcpHttpServer } from "./server/os-mcp-server.js";

const log = (event: string, meta: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ event, timestamp: new Date().toISOString(), ...meta }));

async function bootstrap() {
  const config = parseAppConfig(process.env);
  log("viper_pro_starting", { appId: config.appId, port: config.listen.port });

  // 1. Start the internal OS MCP Server
  const osMcpPort = config.listen.port + 1; // e.g. 4401
  const osMcp = await startOsMcpHttpServer(osMcpPort, "127.0.0.1");
  log("os_mcp_listening", { url: osMcp.url });

  // 2. Initialize PostgreSQL Database Pool
  const dbConfig = parseDatabaseConfig(process.env);
  const db = createDatabasePool(dbConfig);
  await assertSchemaReady(db);
  await ensureOsMcpServer(db, config.appId, osMcp.url);
  log("viper_pro_database_ready", { database: dbConfig.database });

  // 3. Configure Model Binding
  const modelConfig = parseConfiguredModelConfig(process.env);
  const model = createConfiguredModelBinding(
    modelConfig,
    { now: () => Date.now() },
    runEffortFromDatabase(db),
  );
  log("viper_pro_model_ready", { provider: model.provider, model: model.model });

  // 4. Configure Authentication & Connection Auto-Provisioning
  const baseAuthenticator = createProAuthenticator({ appId: config.appId });
  const authenticate = async (token: string) => {
    const identity = await baseAuthenticator(token);
    if (!identity) return undefined;
    // Auto-ensure OS connection for this actor
    await ensureOsConnectionForActor(db, identity.actorId, config.appId);
    return identity;
  };

  // 5. Start Engine Host
  const host = await startEngineHost(db, {
    http: createProHttpOptions(authenticate, config.cursorSecret),
    engine: {
      ...createProEngineAdapters({ config, osMcpUrl: osMcp.url }),
      model,
    },
    listen: config.listen,
  });

  log("viper_pro_listening", {
    address: host.address,
    appId: config.appId,
    osMcpUrl: osMcp.url,
  });

  // Handle shutdown
  const shutdown = async () => {
    log("viper_pro_shutting_down");
    await osMcp.close();
    await host.close();
    await db.end();
  };

  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());

  await runEngineHostUntilSignal(host);
}

bootstrap().catch((error) => {
  console.error("Viper Pro Fatal Bootstrap Error:", error);
  process.exitCode = 1;
});
