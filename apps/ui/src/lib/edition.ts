export type ViperEdition = "host" | "pro";

/**
 * Returns current edition: "pro" (autonomous agent workspace) or "host" (embedded/HRIS agent).
 * Default is "host".
 */
export function getViperEdition(): ViperEdition {
  if (typeof process !== "undefined" && process.env?.NEXT_PUBLIC_VIPER_EDITION === "pro") {
    return "pro";
  }
  return "host";
}

export function isProEdition(): boolean {
  return getViperEdition() === "pro";
}

export function isMultiModelEnabled(): boolean {
  if (typeof process !== "undefined" && process.env) {
    return process.env.NEXT_PUBLIC_ENABLE_MULTI_MODEL === "true" || process.env.NEXT_PUBLIC_MULTI_MODEL === "true";
  }
  return false;
}
