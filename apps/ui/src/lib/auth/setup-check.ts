/**
 * Server side (proxy.ts): does Viper Pro still need its first-run setup? Asks core's public status endpoint.
 * "Set up" never goes back to "not set up", so a `false` answer is cached for the life of the process; `true` is
 * re-checked after a few seconds. When core cannot be reached the answer is unknown and nothing is redirected
 * (the chat itself shows that the server is down).
 */
let doneForGood = false;
let lastTrue = 0;
const RECHECK_MS = 3000;

export async function setupNeeded(fetcher: typeof fetch = fetch, now: () => number = Date.now): Promise<boolean | undefined> {
  if (doneForGood) return false;
  if (lastTrue > 0 && now() - lastTrue < RECHECK_MS) return true;
  const core = (process.env.VIPER_HOST_URL ?? "http://127.0.0.1:4300").replace(/\/$/, "");
  const needsSetup = await askCore(`${core}/api/pro/setup/status`, fetcher);
  if (needsSetup === false) doneForGood = true;
  if (needsSetup === true) lastTrue = Math.max(1, now());
  return needsSetup;
}

async function askCore(url: string, fetcher: typeof fetch): Promise<boolean | undefined> {
  try {
    const response = await fetcher(url, { cache: "no-store", signal: AbortSignal.timeout(2000) });
    if (!response.ok) return undefined;
    const { needsSetup } = (await response.json()) as { needsSetup?: boolean };
    return typeof needsSetup === "boolean" ? needsSetup : undefined;
  } catch { return undefined; }
}

/** Tests only: forget the cached answer. */
export function resetSetupCheck(): void { doneForGood = false; lastTrue = 0; }

/**
 * Loop breaker for /chat <-> /setup.
 *
 * The proxy decides from core's server-side answer, while /setup decides from the browser's answer. When those two
 * disagree (two cores, a reset database, a cached answer, a restart in between) each page sends the visitor to the
 * other one, forever. The bounce is allowed once per window; after that the request is served so the page can show
 * the real problem instead of reloading indefinitely.
 */
export const SETUP_REDIRECT_COOKIE = "viper_setup_bounce";
const SETUP_BOUNCE_WINDOW_MS = 10_000;

/** True when a /setup bounce already happened moments ago, so another redirect would restart the loop. */
export function setupBounceRecent(cookieValue: string | undefined, now: number = Date.now()): boolean {
  if (!cookieValue) return false;
  const at = Number(cookieValue);
  if (!Number.isFinite(at) || at <= 0) return false;
  const age = now - at;
  // A stamp from the future (clock skew, tampering) is not trusted as a recent bounce.
  return age >= -1000 && age < SETUP_BOUNCE_WINDOW_MS;
}
