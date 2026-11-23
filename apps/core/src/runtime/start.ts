import { assertSchemaReady, createDatabasePool, createEngineLearning, createEngineRecall, runEffortFromDatabase } from "viper-engine";
import { ProcedureBank } from "../procedures/bank.js";
import { ProcedureEvidenceReader } from "../procedures/evidence.js";
import { createProModelBinding } from "../models/binding.js";
import { DynamicModelManager } from "../models/dynamic.js";
import { PUBLIC_HOST_ROUTES, startProEngineHost } from "./host.js";
import { AuthStore } from "../auth/store.js";
import { prepareAccounts } from "../auth/bootstrap.js";
import { PUBLIC_AUTH_ROUTES } from "../auth/routes.js";
import type { AppConfig } from "../config/env.js";
import { createProEngineAdapters, createProHttpOptions } from "./engine-options.js";
import { authentication, type Authenticate } from "./authentication.js";
import { ensureOsConnectionForActor, ensureOsMcpServer } from "./provisioning.js";
import { acquireSingleInstance, type SingleInstanceLock } from "./single-instance.js";
import { startOsMcpHttpServer } from "../server/os-mcp-server.js";
import { startupFingerprint } from "./fingerprint.js";
import { WorkClaims, claimsFile } from "../coordination/claims.js";
import { assertWorkspace } from "./workspace.js";
import { WorkspaceStore } from "../workspace/store.js";
import { WorkspaceResourcesPool } from "../workspace/resources.js";
import { assertProSchema } from "../workspace/schema.js";
import { EvolutionStore } from "../evolution/store.js";
import { EvolutionService } from "../evolution/service.js";
import { evaluator } from "../evolution/evaluation.js";
import { closeSharedBrowserPool } from "../browser/pool.js";
import { artifactSigner } from "../artifacts/links.js";
import { registerArtifactRoute } from "../artifacts/route.js";
import type { TrustedScope } from "viper-engine";

export interface ProDependencies { readonly createModel?: typeof createProModelBinding; readonly authenticate?: Authenticate }
export async function startPro(config: AppConfig, dependencies: ProDependencies = {}) {
  await assertWorkspace(config.workspaceRoot);
  const pool = createDatabasePool(config.database);
  const accounts = new AuthStore(pool);
  const auth = authentication(config.access, dependencies.authenticate, accounts);
  const locks = createDatabasePool({ ...config.database, maxConnections: 1 });
  locks.on("error", () => undefined);
  let lock: SingleInstanceLock | undefined;
  let os: Awaited<ReturnType<typeof startOsMcpHttpServer>> | undefined;
  let host: Awaited<ReturnType<typeof startProEngineHost>> | undefined;
  const workspaces = new WorkspaceResourcesPool(new WorkspaceStore(pool), config, auth.verified, () => accounts.cachedOwnerActor());
  let closing: Promise<void> | undefined;
  const close = () => closing ??= (async () => {
    const results = [];
    for (const work of [() => host?.close(), () => os?.close(), () => workspaces.close(), () => closeSharedBrowserPool(), () => lock?.release(), () => pool.end(), () => locks.end()]) {
      try { await work(); } catch (error) { results.push(error); }
    }
    if (results.length) throw new Error("Pro shutdown failed");
  })();
  try {
    await assertSchemaReady(pool);
    await assertProSchema(pool);
    lock = await acquireSingleInstance(() => locks.connect(), config.appId, { waitMs: config.singletonWaitMs });
    const accountRuntime = await prepareAccounts(accounts, config); // before the model binding: loads saved keys
    const procedures = config.proceduresEnabled ? new ProcedureBank(createEngineRecall(pool), createEngineLearning(pool), new ProcedureEvidenceReader(pool)) : undefined;
    const evolution = config.evolution.enabled ? new EvolutionService(config.workspaceRoot, workspaces, new EvolutionStore(pool, workspaces.store), evaluator(config), !config.requireDocker, config.evolution.digest ?? "unconfigured") : undefined;
    const artifacts = artifactSigner(config.cursorSecret, config.fileLinkTtlMs);
    const fingerprint = await startupFingerprint(config);
    os = await startOsMcpHttpServer(config.mcpPort, "127.0.0.1", { workspaceRoot: config.workspaceRoot, workspaces, artifacts,
      ...(fingerprint ? { fingerprint } : {}), claims: new WorkClaims(claimsFile(config.workspaceRoot)),
      ...(procedures ? { procedures } : {}), ...(evolution ? { evolution } : {}) });
    const osMcpUrl = os.url;
    await ensureOsMcpServer(pool, config.appId, osMcpUrl);
    const modelManager = new DynamicModelManager({ now: () => Date.now() }, runEffortFromDatabase(pool));
    const model = dependencies.createModel
      ? dependencies.createModel(config.model, { now: () => Date.now() }, runEffortFromDatabase(pool))
      : modelManager.getBinding();
    const authenticate = async (token: string) => {
      const identity = await auth.authenticate(token);
      if (!identity) return undefined;
      if (identity.tenantId) await ensureOsMcpServer(pool, config.appId, osMcpUrl, identity.tenantId);
      await ensureOsConnectionForActor(pool, identity.actorId, config.appId, identity.tenantId);
      return identity;
    };
    const rootFor = async (scope: TrustedScope, workspaceId: string) => (await workspaces.resolve(scope, workspaceId, false)).workspaceRoot;
    const routes = (app: Parameters<typeof registerArtifactRoute>[0]) => {
      registerArtifactRoute(app, { signer: artifacts, authenticate, rootFor, log: event => console.log(JSON.stringify(event)) });
      accountRuntime.register(app, modelManager);
    };
    host = await startProEngineHost(pool, { listen: config.listen, modelManager, routes,
      http: createProHttpOptions(authenticate, config.cursorSecret, config.userMemory, [...PUBLIC_HOST_ROUTES, ...PUBLIC_AUTH_ROUTES]),
      engine: { ...createProEngineAdapters({ config, osMcpUrl, osMcpToken: os.accessToken, credentialForScope: os.credentialForScope }), model } });
    void lock.lost.then(() => { process.exitCode = 1; return close(); }).catch(() => undefined);
    return { address: host.address, done: host.done, close };
  } catch (error) { await close().catch(() => undefined); throw error; }
}

