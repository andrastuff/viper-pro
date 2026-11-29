/** Loopback addresses: core reachable only from this machine (the web UI forwards to it). */
const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

/**
 * Core's API is meant to sit behind the web UI on the same machine (see deploy/*.example). Listening on another interface
 * exposes the engine API to the network; allowed on purpose (containers, split hosts) but announced loudly.
 */
export function exposureWarning(host: string): string | undefined {
  if (LOOPBACK.has(host.trim().toLowerCase())) return undefined;
  return JSON.stringify({ event: "viper_pro_core_exposed", host,
    warning: "Core API listens beyond this machine. Keep it behind a firewall or set VIPER_PRO_LISTEN_HOST=127.0.0.1 and expose only the web UI." });
}
