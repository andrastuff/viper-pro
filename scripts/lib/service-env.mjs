// Environment for the service launcher (service.mjs). Plain Node, no dependencies.
//
// The root .env is the source of truth, but a variable that is already set in the process environment wins over it
// (Docker, CI, an operator's shell). The restart worker is spawned by core, so its process environment is a copy of the
// environment core was started with. That copy already contains every value core once took from .env, so an edit
// to .env was shadowed by its own old value on each restart. (Seen 2026-12-03: VIPER_CONTEXT_TARGET_TOKENS 250000 ->
// 32768 and 60000 changed nothing, and the same applies to the VIPER_RUN_* limits.)
//
// Fix: remember which keys were taken from the file (VIPER_ENV_FILE_KEYS, passed to the children) and treat
// those as "not set by the operator" the next time, so .env is read again for them. Anything else that was in the
// environment (a real operator override) keeps winning.
export const ENV_FILE_KEYS = "VIPER_ENV_FILE_KEYS";

export function mergeServiceEnv(fileEnv, processEnv) {
  const fromFile = new Set((processEnv[ENV_FILE_KEYS] ?? "").split(",").filter(Boolean));
  const inherited = Object.fromEntries(Object.entries(processEnv)
    .filter(([key, value]) => key !== ENV_FILE_KEYS && value !== undefined && !fromFile.has(key)));
  const merged = { ...fileEnv, ...inherited };
  const taken = Object.keys(fileEnv).filter(key => !Object.hasOwn(inherited, key));
  if (taken.length > 0) merged[ENV_FILE_KEYS] = taken.join(",");
  return merged;
}
