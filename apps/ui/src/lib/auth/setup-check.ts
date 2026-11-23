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
