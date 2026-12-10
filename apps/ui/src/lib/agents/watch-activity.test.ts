import { afterEach, describe, expect, it, vi } from "vitest";
import { createViperClient } from "@/lib/viper/client";
import { replayAgentActivity, watchAgentActivity, type AgentObservation, type AgentWatchClient } from "./watch-activity";

afterEach(() => vi.useRealTimers());
const tick = async () => { for (let n = 0; n < 30; n++) await Promise.resolve(); };
describe("child activity stream", () => {
  it("reads real SSE frames through the client and stops on terminal events", async () => {
    const frames = ["run.started", "tool.started", "run.completed"].map((type, index) => {
      const event = { runId: "child", eventId: `e${index}`, sequence: index, type, occurredAt: 1000 + index, payload: { tool: { name: "os_info", arguments: { secret: "hidden" } } } };
      return `id: c${index}\ndata: ${JSON.stringify(event)}\n\n`;
    }).join("");
    const fetcher = vi.fn(async () => new Response(frames, { headers: { "Content-Type": "text/event-stream" } }));
    const api = createViperClient({ baseUrl: "/viper-api", getToken: () => null, fetch: fetcher });
    const updates: AgentObservation[] = [];
    const stop = watchAgentActivity(api, "child", value => updates.push(value));
    await vi.waitFor(() => expect(updates.at(-1)?.activity.status).toBe("completed"));
    expect(updates.at(-1)?.activity.history[1].tool).toBe("os_info");
    expect(JSON.stringify(updates)).not.toContain("hidden");
    expect(fetcher).toHaveBeenCalledTimes(1);
    stop();
  });
  it("reconnects with cursor, ignores duplicates and cancels pending retries", async () => {
    vi.useFakeTimers();
    const event = { runId: "child", eventId: "e1", sequence: 1, type: "tool.started", payload: {} };
    const events = vi.fn<AgentWatchClient["events"]>(async function* () { yield { cursor: "c1", event }; throw new Error("offline"); });
    const updates: AgentObservation[] = [];
    const stop = watchAgentActivity({ events, run: vi.fn() }, "child", value => updates.push(value));
    await tick();
    expect(updates.at(-1)?.connected).toBe(false);
    await vi.advanceTimersByTimeAsync(3000);
    expect(events.mock.calls[1][1]).toBe("c1");
    expect(updates.at(-1)?.activity.history).toHaveLength(1);
    stop();
    expect(events.mock.calls[0][2].aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(10000);
    expect(events).toHaveBeenCalledTimes(2);
  });
  it("reconciles closed streams with the authoritative terminal snapshot", async () => {
    const events: AgentWatchClient["events"] = async function* () { yield { cursor: undefined, open: true }; };
    const run = vi.fn<AgentWatchClient["run"]>(async () => ({ runId: "child", conversationId: "c", status: "failed", revision: 2 }));
    const updates: AgentObservation[] = [];
    const stop = watchAgentActivity({ events, run }, "child", value => updates.push(value));
    await tick();
    expect(updates.at(-1)?.activity.status).toBe("failed");
    stop();
  });
  it("replays durable events once for settled runs to populate toolCount without polling", async () => {
    const events: AgentWatchClient["events"] = async function* () {
      yield { cursor: "c1", event: { runId: "child", eventId: "e1", sequence: 1, type: "tool.started", occurredAt: 1000, payload: { tool: { name: "os_file_read" } } } };
      yield { cursor: "c2", event: { runId: "child", eventId: "e2", sequence: 2, type: "run.completed", occurredAt: 2500, payload: {} } };
    };
    const updates: AgentObservation[] = [];
    const stop = replayAgentActivity({ events }, "child", value => updates.push(value));
    await tick();
    expect(updates).toHaveLength(1);
    expect(updates[0]?.activity.status).toBe("completed");
    expect(updates[0]?.activity.toolCount).toBe(1);
    expect(updates[0]?.activity.startedAt).toBe(1000);
    stop();
  });
});
