import { randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
/** Internal capability token, independent from future Pro user auth. Never persisted or logged. */
export function internalAccess(token = randomBytes(32).toString("hex")) {
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("Invalid internal MCP token");
  const expected = Buffer.from("Bearer " + token);
  return { token, accepts(request: IncomingMessage) {
    if (request.headers.origin !== undefined) return false;
    const actual = Buffer.from(request.headers.authorization ?? "");
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } };
}
