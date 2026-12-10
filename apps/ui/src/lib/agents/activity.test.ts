import { describe, expect, it } from "vitest";
import { applyAgentEvent, emptyActivity } from "./activity";
import type { DurableEvent } from "@/lib/viper/types";

const event = (sequence: number, type: string): DurableEvent => ({ eventId: `e${sequence}`, runId: "child", sequence, type, occurredAt: sequence * 1000, payload: {} });
describe("sub-agent activity", () => {
  it("tracks approvals, resumed tools and terminal status; ignores replay", () => {
    let state = applyAgentEvent(emptyActivity(), event(1, "approval.required"));
    expect(state.status).toBe("waiting_for_approval");
    state = applyAgentEvent(state, event(2, "tool.started"));
    expect(state.status).toBe("running");
    state = applyAgentEvent(state, event(3, "run.failed"));
    expect(state.status).toBe("failed");
    expect(applyAgentEvent(state, event(2, "run.started"))).toBe(state);
  });
  it("bounds history, drops model text and keeps tool metadata only", () => {
    let state = emptyActivity();
    for (let i = 0; i < 45; i++) state = applyAgentEvent(state, event(i, "tool.started"));
    expect(state.history).toHaveLength(20);
    expect(state.toolCount).toBe(45);
    const next = applyAgentEvent(state, { ...event(46, "message.completed"), payload: { secret: "private-text" } });
    expect(next.history).toBe(state.history);
    expect(JSON.stringify(next)).not.toContain("private-text");
  });
});
