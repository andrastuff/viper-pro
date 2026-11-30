import type { TrustedScope } from "viper-engine";
import type { ProPool } from "../runtime/database.js";
import { collectInstallationAudit } from "../dreaming/audit.js";
import { DreamingStore } from "../dreaming/store.js";
import { triageAudit } from "../dreaming/triage.js";

/** Only structured, opted-in audit observations are available to the operator. */
export function dreamingEvolutionTriage(pool: ProPool, now: () => number = Date.now) {
  const store = new DreamingStore(pool, now);
  return async (scope: TrustedScope) => {
    const settings = await store.settings(JSON.stringify(["installation_audit", scope.appId]));
    if (!settings?.enabled || settings.mode !== "installation_audit") throw new Error("Dreaming installation audit is not enabled");
    const report = await collectInstallationAudit(pool, scope.appId, now(), process.env.npm_package_version ?? "unknown");
    return { from: report.from, to: report.to, truncated: report.truncated, candidates: triageAudit(report.findings),
      limitations: report.limitations };
  };
}
