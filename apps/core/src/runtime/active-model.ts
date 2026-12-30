import type { TrustedScope } from "viper-engine";
import type { AuthStore } from "../auth/store.js";
import { claudeAuthSource } from "../integrations/claude/routes.js";
import type { DynamicModelManager } from "../models/dynamic.js";
import { userModelSelection, type UserSelectionOptions } from "../models/user-selection.js";

export function createActiveModelReader(accounts: AuthStore, workspaceRoot: string, getManager: () => DynamicModelManager | undefined,
  options: UserSelectionOptions = {}) {
  return async (scope: TrustedScope) => {
    const modelManager = getManager();
    if (!modelManager) return undefined;
    const selection = await userModelSelection(accounts, modelManager, undefined, undefined, options).current(scope);
    return { provider: selection.provider, model: selection.model, ...(selection.effort ? { effort: selection.effort } : {}),
      ...(selection.provider === "anthropic" ? { authSource: claudeAuthSource(workspaceRoot) } : {}) };
  };
}
