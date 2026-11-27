/** Parse a bounded Antigravity IDE state value without exposing credential material in errors. */
const MAX_INPUT = 256 * 1024;
const MAX_NODES = 64;

function decode(value: string): Buffer | undefined {
  if (!/^[A-Za-z0-9+/_=-]+$/.test(value) || value.length > MAX_INPUT) return;
  try {
    const result = Buffer.from(value, "base64url");
    return result.length ? result : undefined;
  } catch { return; }
}

/** Returns an unambiguous refresh token; callers must never log or persist the result. */
export function extractRefreshToken(value: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_INPUT) throw new Error("Invalid Antigravity credential format");
  const first = decode(value);
  if (!first) throw new Error("Invalid Antigravity credential format");
  const pending = [first]; const matches = new Set<string>();
  for (let index = 0; index < pending.length && index < MAX_NODES; index++) {
    collect(pending[index]!, pending, matches);
  }
  if (matches.size !== 1) throw new Error("Antigravity credential unavailable or ambiguous");
  return [...matches][0]!;
}

function collect(node: Buffer, pending: Buffer[], matches: Set<string>) {
  const data = node.toString("latin1");
  for (const match of data.matchAll(/1\/\/[A-Za-z0-9._-]{20,512}(?![A-Za-z0-9._-])/g)) matches.add(match[0]);
  for (const match of data.matchAll(/[A-Za-z0-9+/_=-]{32,4096}/g)) {
    if (pending.length >= MAX_NODES) break;
    const next = decode(match[0]); if (next) pending.push(next);
  }
}
