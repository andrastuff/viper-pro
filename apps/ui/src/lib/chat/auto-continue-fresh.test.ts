import { describe, expect, it } from "vitest";
import { AUTO_CONTINUE_FRESH_MS, claimAutoContinue, isFreshLimit } from "./auto-continue";

describe("auto-continue safety", () => {
  it("only continues a limit reached just now, never one from an old conversation", () => {
    const now = 1_000_000_000;
    expect(isFreshLimit(now - 5_000, now)).toBe(true);
    expect(isFreshLimit(now - AUTO_CONTINUE_FRESH_MS - 1, now)).toBe(false);
    expect(isFreshLimit(now - 3 * 86_400_000, now)).toBe(false);
  });
  it("sends once per limit notice across tabs", () => {
    const map = new Map<string, string>();
    const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
    expect(claimAutoContinue("m1", storage)).toBe(true);
    expect(claimAutoContinue("m1", storage)).toBe(false);
    expect(claimAutoContinue("m2", storage)).toBe(true);
  });
});
