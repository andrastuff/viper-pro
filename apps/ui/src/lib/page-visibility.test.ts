import { afterEach, describe, expect, it, vi } from "vitest";
import { watchIdle } from "./chat/idle-watch";
import { startVisiblePoll } from "./page-visibility";

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

afterEach(() => { setVisibility("visible"); vi.useRealTimers(); });

describe("startVisiblePoll", () => {
  it("backs off while nothing changes and returns to the base interval on a change", async () => {
    vi.useFakeTimers();
    const results = [false, false, true];
    const poll = vi.fn(async () => results.shift() ?? false);
    const stop = startVisiblePoll(poll, 1000, 4000);
    await vi.advanceTimersByTimeAsync(1000); // 1st poll (no change) -> next in 1500
    expect(poll).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1499);
    expect(poll).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1); // 2nd poll (no change) -> next in 2250
    expect(poll).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2250); // 3rd poll (changed) -> back to 1000
    expect(poll).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1000);
    expect(poll).toHaveBeenCalledTimes(4);
    stop();
  });

  it("never polls while the tab is hidden and refreshes once when it returns", async () => {
    vi.useFakeTimers();
    const poll = vi.fn(async () => true);
    setVisibility("hidden");
    const stop = startVisiblePoll(poll, 1000);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(poll).not.toHaveBeenCalled();
    setVisibility("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(poll).toHaveBeenCalledTimes(1);
    stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(poll).toHaveBeenCalledTimes(1);
  });

  it("keeps a single request in flight", async () => {
    vi.useFakeTimers();
    let release: () => void = () => undefined;
    const poll = vi.fn(() => new Promise<boolean>((resolve) => { release = () => resolve(true); }));
    const stop = startVisiblePoll(poll, 1000);
    await vi.advanceTimersByTimeAsync(1000);
    setVisibility("visible"); // a focus event while the request is still running must not start a second one
    await vi.advanceTimersByTimeAsync(5000);
    expect(poll).toHaveBeenCalledTimes(1);
    release();
    stop();
  });
});

describe("watchIdle backoff", () => {
  it("spaces ticks out while they report no change, resets on a change, and sleeps while hidden", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const results: Array<boolean | void> = [false, false, true];
    const tick = vi.fn(async () => results.shift());
    watchIdle(controller.signal, 100, tick);
    await vi.advanceTimersByTimeAsync(100);
    expect(tick).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(150); // 1.5x after the first quiet tick
    expect(tick).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(225);
    expect(tick).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(100); // changed -> base interval again
    expect(tick).toHaveBeenCalledTimes(4);

    setVisibility("hidden");
    await vi.advanceTimersByTimeAsync(60_000);
    const hiddenCalls = tick.mock.calls.length;
    expect(hiddenCalls).toBeLessThanOrEqual(5);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(tick.mock.calls.length).toBe(hiddenCalls);
    setVisibility("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(tick.mock.calls.length).toBe(hiddenCalls + 1);
    controller.abort();
  });
});
