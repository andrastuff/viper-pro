// Shared first-run setup and onboarding for production and development launchers.
import fs from "node:fs";
import path from "node:path";
import { LaunchError, ROOT, markSetupDone, openBrowser, readEnv, run, setupDone, step, warn, workspaceRoot } from "./launch.mjs";
import { databaseDriver, requireDatabaseDriver } from "./database-config.mjs";
import { startDatabaseWizard } from "./database-wizard.mjs";

export async function prepareLaunch(open) {
  const driver = databaseDriver({ ...readEnv(), ...process.env });
  const setup = path.join(ROOT, "scripts", "setup.mjs");
  if (!driver) {
    step("Preparing first run");
    await run(process.execPath, [setup, "--prepare-only"]);
    const wizard = await startDatabaseWizard();
    console.log(`\nOpen database setup: ${wizard.url}\n`);
    if (open) openBrowser(wizard.url);
    await wizard.selected;
    markSetupDone();
    return { wizard, open, migrated: true };
  }
  requireDatabaseDriver(driver);
  if (!setupDone()) {
    step("First start: running setup");
    await run(process.execPath, [setup]);
    return { open, migrated: true };
  }
  return { open, migrated: false };
}

export async function startPage(coreUrl, uiUrl, env) {
  try {
    const response = await fetch(`${coreUrl}/api/pro/setup/status`, { signal: AbortSignal.timeout(3000) });
    if (!response.ok) throw new Error(`setup status returned HTTP ${response.status}`);
    const status = await response.json();
    if (typeof status.needsSetup !== "boolean") throw new Error("invalid setup status");
    if (!status.needsSetup) return { url: `${uiUrl}/chat` };
    if (status.phase === "continue") return { url: `${uiUrl}/login?reason=continue&next=%2Fsetup` };
    if (status.phase !== "account") throw new Error("unknown setup phase");
    try {
      const { code } = JSON.parse(fs.readFileSync(path.join(workspaceRoot(env), ".viper", "state", "setup-code.json"), "utf8"));
      if (typeof code !== "string" || !code) throw new Error("missing code");
      return { url: `${uiUrl}/setup#code=${encodeURIComponent(code)}`, code };
    } catch {
      warn("Could not read the setup code. Open the setup page and use the code in the core terminal if requested.");
      return { url: `${uiUrl}/setup` };
    }
  } catch (error) {
    throw new LaunchError(`Cannot determine onboarding status: ${error.message}. Check the core logs and run the launcher again.`);
  }
}
