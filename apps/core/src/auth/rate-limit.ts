/**
 * Login brute-force limit: after MAX_FAILURES failed attempts for a username (or from one address) within WINDOW_MS,
 * further attempts are refused until the window passes. In memory: Pro is a single process (singleton lock).
 */
const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60_000;

export class LoginLimiter {
  private readonly failures = new Map<string, number[]>();
  constructor(private readonly now: () => number = Date.now) {}

  /** Milliseconds until the next attempt is allowed (0 = allowed now). */
  retryAfter(keys: readonly string[]): number {
    const now = this.now();
    return Math.max(0, ...keys.map(key => {
      const recent = (this.failures.get(key) ?? []).filter(at => now - at < WINDOW_MS);
      this.failures.set(key, recent);
      return recent.length >= MAX_FAILURES ? recent[0]! + WINDOW_MS - now : 0;
    }));
  }

  fail(keys: readonly string[]) { for (const key of keys) this.failures.set(key, [...(this.failures.get(key) ?? []), this.now()]); }
  reset(keys: readonly string[]) { for (const key of keys) this.failures.delete(key); }
}
