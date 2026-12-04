import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ChatDriver, ConversationSummary } from "@/lib/chat/types";
import { refreshHistory, useConversationPages } from "./use-conversations";

const item = (n: number): ConversationSummary => ({ id: `c${n}`, title: `Chat ${n}`, updatedAt: 10_000 - n });
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => item(from + i));

function fakeDriver() {
  const first = vi.fn(async () => range(1, 50));
  const more = vi.fn<() => Promise<readonly ConversationSummary[] | null>>(async () => range(51, 60));
  return { driver: { listConversations: first, moreConversations: more } as unknown as ChatDriver, first, more };
}

describe("sidebar pages", () => {
  it("opening a chat keeps the older pages already loaded; refreshHistory starts over", async () => {
    const { driver, first } = fakeDriver();
    const { result, rerender } = renderHook(({ id }) => useConversationPages(driver, id, "idle"), { initialProps: { id: null as string | null } });
    await waitFor(() => expect(result.current.list).toHaveLength(50));
    expect(result.current.hasMore).toBe(true);
    await act(async () => { await result.current.loadMore(); });
    expect(result.current.list).toHaveLength(60);
    first.mockResolvedValueOnce([item(55), ...range(1, 49)]); // c55 moved to the top
    rerender({ id: "c55" });
    await waitFor(() => expect(result.current.list?.[0]?.id).toBe("c55"));
    expect(result.current.list).toHaveLength(60);
    expect(result.current.list?.filter((c) => c.id === "c55")).toHaveLength(1);
    act(() => refreshHistory());
    await waitFor(() => expect(result.current.list).toHaveLength(50));
  });

  it("a short first page has no 'load more'; a failed page keeps the button (stalled), not a silent end", async () => {
    const short = fakeDriver();
    short.first.mockResolvedValue(range(1, 3));
    const { result: few } = renderHook(() => useConversationPages(short.driver, null, "idle"));
    await waitFor(() => expect(few.current.list).toHaveLength(3));
    expect(few.current.hasMore).toBe(false);

    const failing = fakeDriver();
    failing.more.mockRejectedValueOnce(new Error("401"));
    const { result } = renderHook(() => useConversationPages(failing.driver, null, "idle"));
    await waitFor(() => expect(result.current.list).toHaveLength(50));
    await act(async () => { await result.current.loadMore(); });
    expect(result.current.hasMore).toBe(true);
    expect(result.current.stalled).toBe(true);
    await act(async () => { await result.current.loadMore(); });
    expect(result.current.stalled).toBe(false);
    expect(result.current.list).toHaveLength(60);
  });

  it("loads initial history immediately even if active run is running on reload and retries transient initial failures", async () => {
    vi.useFakeTimers();
    try {
      const first = vi.fn(async () => range(1, 2))
        .mockRejectedValueOnce(new Error("503"));
      const driver = { listConversations: first } as unknown as ChatDriver;
      const { result } = renderHook(() => useConversationPages(driver, "c1", "running", true));

      await act(async () => { await Promise.resolve(); });
      expect(result.current.list).toBeNull();

      await act(async () => { await vi.advanceTimersByTimeAsync(1_600); });
      expect(result.current.list).toHaveLength(2);
      expect(first).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
