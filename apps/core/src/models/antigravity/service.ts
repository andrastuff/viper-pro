import { runEffortFromDatabase, type TrustedScope } from "viper-engine";
import { SecretBox } from "../../auth/crypto.js";
import type { AuthStore } from "../../auth/store.js";
import type { ProPool } from "../../runtime/database.js";
import { AntigravityClient } from "./client.js";
import { AntigravityGateway } from "./gateway.js";
import { ResilientModelGateway } from "../resilient-gateway.js";
import { readLocalOAuthClient } from "./ide.js";
import { AntigravitySignatureStore } from "./signatures.js";
import { AntigravityTokenStore } from "./token-store.js";

export function createAntigravityService(pool: ProPool, accounts: AuthStore, secret: Uint8Array | string) {
  const box = new SecretBox(secret), tokens = new AntigravityTokenStore(accounts, box);
  let publicClient: ReturnType<typeof readLocalOAuthClient> | undefined;
  const resolveClient = () => publicClient ??= readLocalOAuthClient().catch(error => { publicClient = undefined; throw error; });
  const client = new AntigravityClient({ tokens, resolveClient });
  // Transient failures (dropped connection, incomplete candidate) were surfaced straight to the user: retry them with backoff first.
  const gateway = new ResilientModelGateway(
    new AntigravityGateway(client, new AntigravitySignatureStore(pool, box), runEffortFromDatabase(pool)), { now: () => Date.now() });
  const verify = (scope: TrustedScope, token: string) => new AntigravityClient({ tokens: { load: async () => token }, resolveClient }).models(scope);
  return { tokens, client, gateway, verify, resolveClient };
}
