/**
 * Navigation loop breaker for the whole UI, not just /chat -> /setup.
 *
 * Every place that moves the browser (sign-in, setup wizard, expired session, /embed opened directly) can, together with
 * a route guard that disagrees with it, navigate to the same page again and again. A guard in the proxy cannot see the
 * whole picture: the browser can bounce /login -> /setup -> /chat -> /login without any single hop looking wrong.
 *
 * The ledger keeps the last few destinations per tab (sessionStorage: no secrets, gone when the tab closes). Navigating
 * to a destination already visited in the last NAV_LOOP_WINDOW_MS is refused, so the caller can show a real message
 * instead of the page silently reloading. Nothing is blocked cross-tab and nothing survives a restart, so a normal
 * reload or a deliberate second visit after the window still works.
 */
export const NAV_LEDGER_KEY = "viper:nav-ledger";
export const NAV_LOOP_WINDOW_MS = 10_000;
const LEDGER_MAX = 20;

export type NavMode = "assign" | "replace";
export type NavOutcome =
  /** The browser was sent to the destination. */
  | { readonly kind: "navigated"; readonly to: string }
  /** The same destination was already opened moments ago: the loop would restart, so nothing happened. */
  | { readonly kind: "blocked"; readonly to: string }
  /** Not a same-origin absolute path (a full URL to another origin is refused). */
  | { readonly kind: "invalid" };

interface LedgerEntry { readonly to: string; readonly at: number }

export interface NavDeps {
  /** sessionStorage-like store; a failing store (private mode) must not break navigation. */
  readonly read: (key: string) => string | null;
  readonly write: (key: string, value: string) => void;
  readonly now: () => number;
  readonly assign: (url: string, mode: NavMode) => void;
  readonly origin: string;
}

export function browserNavDeps(win: Window = window): NavDeps {
  return {
    read: (key) => { try { return win.sessionStorage.getItem(key); } catch { return null; } },
    write: (key, value) => { try { win.sessionStorage.setItem(key, value); } catch { /* storage full or blocked */ } },
    now: () => Date.now(),
    assign: (url, mode) => { if (mode === "replace") win.location.replace(url); else win.location.assign(url); },
    origin: win.location.origin,
  };
}

/**
 * Send the browser to `target`, unless that destination was already opened within the window.
 * `target` must be a same-origin path (`/chat`, `/login?next=%2Fchat`); absolute URLs are refused.
 */
export function safeNavigate(target: string, deps: NavDeps = browserNavDeps(), mode: NavMode = "assign"): NavOutcome {
  const resolved = resolveSameOrigin(target, deps.origin);
  if (resolved === null) return { kind: "invalid" };
  const at = deps.now();
  const ledger = readLedger(deps);
  if (isRecentLoop(ledger, resolved, at)) return { kind: "blocked", to: resolved };
  deps.write(NAV_LEDGER_KEY, JSON.stringify([...ledger, { to: resolved, at }].slice(-LEDGER_MAX)));
  deps.assign(resolved, mode);
  return { kind: "navigated", to: resolved };
}

/** Forget the ledger: after a successful sign-in the visitor is expected to land on /chat again. */
export function clearNavLedger(deps: NavDeps = browserNavDeps()): void {
  deps.write(NAV_LEDGER_KEY, "[]");
}

/** True when `target` was opened less than NAV_LOOP_WINDOW_MS ago (no side effect; for tests and diagnostics). */
export function recentlyNavigatedTo(target: string, deps: NavDeps = browserNavDeps()): boolean {
  const resolved = resolveSameOrigin(target, deps.origin);
  if (resolved === null) return false;
  return isRecentLoop(readLedger(deps), resolved, deps.now());
}

/**
 * Was `to` already opened within the window? A stamp far in the future (clock skew, a tampered entry) is not trusted:
 * without that guard one bad stamp would block the destination until the wall clock caught up.
 */
function isRecentLoop(ledger: readonly LedgerEntry[], to: string, now: number): boolean {
  return ledger.some((entry) => {
    if (entry.to !== to) return false;
    const age = now - entry.at;
    return age >= -1_000 && age < NAV_LOOP_WINDOW_MS;
  });
}

function readLedger(deps: NavDeps): readonly LedgerEntry[] {
  const raw = deps.read(NAV_LEDGER_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry): entry is LedgerEntry =>
      typeof entry === "object" && entry !== null && typeof (entry as LedgerEntry).to === "string" && Number.isFinite((entry as LedgerEntry).at));
  } catch { return []; }
}

function resolveSameOrigin(target: string, origin: string): string | null {
  try {
    const url = new URL(target, origin);
    if (url.origin !== origin) return null;
    return url.pathname + url.search;
  } catch { return null; }
}