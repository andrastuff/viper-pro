import type { FastifyInstance } from "fastify";
import type { AppConfig } from "../config/env.js";
import type { DynamicModelManager } from "../models/dynamic.js";
import { SecretBox } from "./crypto.js";
import { loadStoredKeys } from "./model-keys.js";
import { LoginLimiter } from "./rate-limit.js";
import { registerAuthRoutes } from "./routes.js";
import { SetupCodes } from "./setup-code.js";
import type { AuthStore } from "./store.js";

/**
 * Account start-up (PLAN-AUTH-ONBOARDING): load model keys saved by the wizard before the model binding is created,
 * and, while there is no owner, issue the one-time setup code (terminal + .viper/state/setup-code.json).
 */
export async function prepareAccounts(accounts: AuthStore, config: AppConfig) {
  const box = new SecretBox(process.env.VIPER_SECRET_KEY?.trim() || config.cursorSecret);
  await loadStoredKeys(accounts, box);
  const codes = new SetupCodes(SetupCodes.fileFor(config.workspaceRoot));
  const setupCode = async () => { const issued = await codes.issue(); if (issued) logSetupCode(issued); };
  if (!(await accounts.owner())) await setupCode();
  const limiter = new LoginLimiter();
  return {
    register(app: FastifyInstance, models: Pick<DynamicModelManager, "getCatalog" | "selectModel">) {
      registerAuthRoutes(app, { store: accounts, box, codes, limiter, models, setupCode,
        python: config.workspacePython.enabled, database: "postgres" });
    },
  };
}

function logSetupCode(issued: { code: string; expiresAt: number }) {
  console.log(JSON.stringify({ event: "viper_pro_setup_required", code: issued.code, open: `http://localhost:3100/setup#code=${issued.code}`,
    expiresAt: new Date(issued.expiresAt).toISOString() }));
}
