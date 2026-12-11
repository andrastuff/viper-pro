import net from "node:net";

/**
 * Node's happy-eyeballs gives every address only 250 ms to connect. On a high-latency route (e.g. an Alibaba Cloud
 * host -> api.telegram.org, ~175 ms RTT with jitter) most new connections then fail with
 * "fetch failed" / ETIMEDOUT,ENETUNREACH. A longer per-attempt budget fixes that without changing address order.
 * Override with VIPER_NET_ATTEMPT_TIMEOUT_MS (10..60000).
 */
const DEFAULT_ATTEMPT_TIMEOUT_MS = 5000;

const requested = Number(process.env.VIPER_NET_ATTEMPT_TIMEOUT_MS);
const timeoutMs = Number.isFinite(requested) && requested >= 10 && requested <= 60000 ? Math.floor(requested) : DEFAULT_ATTEMPT_TIMEOUT_MS;
const setter = (net as unknown as { setDefaultAutoSelectFamilyAttemptTimeout?: (ms: number) => void }).setDefaultAutoSelectFamilyAttemptTimeout;
if (typeof setter === "function") setter(timeoutMs);
