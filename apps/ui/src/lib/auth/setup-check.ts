/**
 * One answer to "does Viper Pro still need its first-run setup?".
 *
 * The answer used to be asked twice: proxy.ts asked core and cached it, while /setup asked core again from the browser.
 * Two answers that disagree (restart, a second core, a reset database) sent the visitor back and forth forever. Both
 * now read this module — directly in the proxy, through /api/setup-status in the browser — so they can differ only by
 * the short re-check window below, never about *whether* setup is needed.
 *
 * "Set up" never goes back to "not set up", so a `false` answer is cached for the life of the process. A `true` answer
 * is re-checked after a few seconds so a finished setup is noticed. When core cannot be reached the answer is unknown
 * and nothing is redirected (the chat itself shows that the server is down).
 */
export interface SetupAnswer {
  readonly needsSetup: boolean;
  /** account = no owner yet (create it); continue = the owner exists but onboarding is unfinished (sign in). */
  readonly phase?: "account" | "continue";
  /** The wizard is reached from the network: the terminal setup code must be entered (or come from the launcher). */
  readonly codeRequired?: boolean;
}

const DONE: SetupAnswer = { needsSetup: false };
const RECHECK_MS = 3000;

let doneForGood = false;
let lastNeeded: { readonly at: number; readonly answer: SetupAnswer } | null = null;

/** The shared setup answer, or undefined when core could not be asked. */
export async function setupStatus(fetcher: typeof fetch = fetch, now: () => number = Date.now): Promise<SetupAnswer | undefined> {
  if (doneForGood) return DONE;
  const cached = lastNeeded;
  if (cached && now() - cached.at < RECHECK_MS) return cached.answer;
  const answer = await askCore(`${coreUrl()}/api/pro/setup/status`, fetcher);
  if (answer === undefined) return undefined;
  if (answer.needsSetup) lastNeeded = { at: Math.max(1, now()), answer };
  else { doneForGood = true; lastNeeded = null; }
  return answer;
}

/** The single boolean the route guard needs. */
export async function setupNeeded(fetcher: typeof fetch = fetch, now: () => number = Date.now): Promise<boolean | undefined> {
  return (await setupStatus(fetcher, now))?.needsSetup;
}

function coreUrl(): string {
  return (process.env.VIPER_HOST_URL ?? "http://127.0.0.1:4300").replace(/\/$/, "");
}

async function askCore(url: string, fetcher: typeof fetch): Promise<SetupAnswer | undefined> {
  try {
    const response = await fetcher(url, { cache: "no-store", signal: AbortSignal.timeout(2000) });
    if (!response.ok) return undefined;
    const body = (await response.json()) as Partial<SetupAnswer>;
    if (typeof body.needsSetup !== "boolean") return undefined;
    const phase = body.phase === "account" || body.phase === "continue" ? body.phase : undefined;
    return { needsSetup: body.needsSetup, ...(phase ? { phase } : {}), codeRequired: Boolean(body.codeRequired) };
  } catch { return undefined; }
}

/** Tests only: forget the cached answer. */
export function resetSetupCheck(): void { doneForGood = false; lastNeeded = null; }

/**
 * Loop breaker for /chat <-> /setup, kept as defence in depth behind the shared answer.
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