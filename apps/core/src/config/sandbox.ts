/** Native preferences apply to verified operators only. Normal/shared workspace execution always requires containers. */
export const SANDBOX_MODES = ["docker-required", "docker-preferred", "native"] as const;
export type SandboxMode = (typeof SANDBOX_MODES)[number];
export function parseSandboxMode(env: Readonly<Record<string, string | undefined>>, _accessMode: string): SandboxMode {
  const raw = env.VIPER_SANDBOX_MODE?.trim(), legacy = checkLegacy(env.VIPER_SANDBOX_REQUIRE_DOCKER, raw);
  if (raw) { const mode = SANDBOX_MODES.find(value => value === raw); if (!mode) throw new Error("Invalid VIPER_SANDBOX_MODE"); return mode; }
  return legacy === "true" ? "docker-required" : "native";
}
function checkLegacy(value: string | undefined, mode: string | undefined) {
  const flag = value?.trim();
  if (flag && flag !== "true" && flag !== "false") throw new Error("Invalid VIPER_SANDBOX_REQUIRE_DOCKER");
  if (flag === "true" && mode && mode !== "docker-required") throw new Error("VIPER_SANDBOX_MODE conflicts with mandatory Docker flag");
  return flag;
}
