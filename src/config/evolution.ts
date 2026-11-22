export function parseEvolutionConfig(env: Readonly<Record<string, string | undefined>>) {
  const enabled = env.VIPER_EVOLUTION_ENABLED?.trim() || "true";
  if (enabled !== "true" && enabled !== "false") throw new Error("Invalid VIPER_EVOLUTION_ENABLED");
  const harness = optional(env.VIPER_EVOLUTION_HARNESS), digest = optional(env.VIPER_EVOLUTION_HARNESS_SHA256);
  validateHarness(harness, digest);
  const image = env.VIPER_EVOLUTION_IMAGE?.trim() || "node:22-alpine";
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_./:@-]{0,255}$/.test(image)) throw new Error("Invalid evolution image");
  return { enabled: enabled === "true", harness, digest, image };
}
function validateHarness(harness: string | undefined, digest: string | undefined) {
  if ((harness === undefined) !== (digest === undefined) || (digest && !/^[a-f0-9]{64}$/.test(digest))) throw new Error("Evolution harness requires a pinned SHA256");
}
function optional(value: string | undefined) { return value?.trim() || undefined; }
