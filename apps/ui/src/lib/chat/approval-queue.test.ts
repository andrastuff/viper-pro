import { describe, expect, it, vi } from "vitest";
import { ViperApiError, type ViperClient } from "@/lib/viper/client";
import type { ApprovalView, DurableEvent, RunSnapshot } from "@/lib/viper/types";
import { HttpChatDriver } from "./http-driver";
import { ApprovalQueue } from "./pending-approvals";

let seq = 100;
const ev = (type: string, payload: Record<string, unknown>, toolCallId: string): DurableEvent =>
  ({ eventId: `e${++seq}`, sequence: seq, runId: "r1", type, payload, toolCallId });
const approval = (id: string, status: ApprovalView["status"] = "pending"): ApprovalView => ({
  approvalId: id, revision: 1, status, expiresAt: 9e12, arguments: { command: id === "ap1" ? "viper restart --dry-run" : "viper restart --delay 30" },
  proposal: { runId: "r1", toolCallId: `t-${id}`, argumentsDigest: "d", tool: { connectionId: "c", serverId: "s", name: "os_shell_exec", definitionVersion: "v" } },
});
const waiting = (pendingApprovals: ApprovalView[]): RunSnapshot =>
  ({ runId: "r1", conversationId: "c1", status: "waiting_for_approval" as never, revision: 3, eventCursor: "snap", pendingApprovals });

describe("ApprovalQueue", () => {
  it("never shows an answered approval again, whatever a snapshot says", () => {
    const queue = new ApprovalQueue();
    expect(queue.offer(approval("ap1"))?.approvalId).toBe("ap1");
    expect(queue.take()?.decided.approvalId).toBe("ap1");
    // Accepted-but-not-consumed (status "accepted") and a lagging snapshot (still "pending") both list ap1.
    expect(queue.sync(waiting([approval("ap1", "accepted"), approval("ap2")]))?.approvalId).toBe("ap2");
    expect(queue.sync(waiting([approval("ap1"), approval("ap2")]))?.approvalId).toBe("ap2");
    expect(queue.offer(approval("ap1"))).toBeNull();
  });

  it("a snapshot replaces the queue instead of extending it", () => {
    const queue = new ApprovalQueue();
    queue.offer(approval("ap1"));
    expect(queue.sync(waiting([approval("ap2")]))?.approvalId).toBe("ap2");
    queue.clear();
    expect(queue.offer(approval("ap1"))?.approvalId).toBe("ap1");
  });
});

/** Two approvals in one run (dry-run, then the real restart), with snapshots taken between the streams. */
function restartRun(decide: () => Promise<unknown>) {
  const streams: DurableEvent[][] = [[ev("approval.required", { approval: approval("ap1") }, "t-ap1")],
    [ev("approval.required", { approval: approval("ap2") }, "t-ap2")]];
  const snapshots = [waiting([approval("ap1")]), waiting([approval("ap1", "accepted"), approval("ap2")])];
  const api = {
    createConversation: vi.fn(async () => ({ conversationId: "c1", revision: 1, updatedAt: 1, messages: [] })),
    startRun: vi.fn(async () => ({ runId: "r1", conversationId: "c1", status: "queued" as const, revision: 1 })),
    run: vi.fn(async () => snapshots.shift() ?? waiting([approval("ap2")])),
    conversation: vi.fn(async () => ({ conversationId: "c1", revision: 1, updatedAt: 1, messages: [] })),
    decideApproval: vi.fn(decide),
    async *events() { for (const [i, event] of (streams.shift() ?? []).entries()) yield { cursor: `c${event.sequence}-${i}`, event }; },
  };
  const driver = new HttpChatDriver(api as unknown as ViperClient, { reconnectDelaysMs: [0, 0], newId: () => `id${++seq}`, streamDelayMs: 0 });
  return { driver, api };
}
const until = async (driver: HttpChatDriver, done: (state: ReturnType<HttpChatDriver["getState"]>) => boolean) => {
  for (let i = 0; i < 300 && !done(driver.getState()); i += 1) await new Promise((resolve) => setTimeout(resolve, 1));
  return driver.getState();
};

describe("HttpChatDriver with several approvals in one run", () => {
  it("shows the second approval, not the answered first one", async () => {
    const { driver, api } = restartRun(async () => ({}));
    await driver.send("restart viper");
    expect((await until(driver, (s) => s.approval?.approvalId === "ap1")).approval?.approvalId).toBe("ap1");
    await driver.decideApproval("accept");
    const state = await until(driver, (s) => s.approval?.approvalId === "ap2");
    expect(state.approval?.approvalId).toBe("ap2");
    expect(state.status).toBe("waiting_for_approval");
    expect(api.decideApproval).toHaveBeenCalledTimes(1);
  });

  it("a decision the server refuses as stale does not fail the run; it shows what really waits", async () => {
    const { driver } = restartRun(async () => { throw new ViperApiError(409, "APPROVAL_EXPIRED", "expired"); });
    await driver.send("restart viper");
    await until(driver, (s) => s.approval?.approvalId === "ap1");
    await driver.decideApproval("accept");
    const state = await until(driver, (s) => s.approval?.approvalId === "ap2");
    expect(state.status).not.toBe("failed");
    expect(state.error).toBeNull();
    expect(state.approval?.approvalId).toBe("ap2");
  });

  it("any other refusal still ends the run with an error", async () => {
    const { driver } = restartRun(async () => { throw new ViperApiError(500, "INTERNAL", "boom"); });
    await driver.send("restart viper");
    await until(driver, (s) => s.approval?.approvalId === "ap1");
    await driver.decideApproval("accept");
    expect((await until(driver, (s) => s.status === "failed")).status).toBe("failed");
  });
});

describe("reload while a run is going on", () => {
  it("replayed approvals that were already used never show; an open one still does", async () => {
    const events = [ev("approval.required", { approval: approval("ap1") }, "t-ap1"), ev("tool.started", {}, "t-ap1"), ev("tool.completed", { outcome: "success" }, "t-ap1"),
      ev("approval.required", { approval: approval("ap2") }, "t-ap2"), ev("tool.failed", { reason: "rejected" }, "t-ap2")];
    const api = {
      conversation: vi.fn(async () => ({ conversationId: "c1", revision: 1, updatedAt: 1, messages: [], activeRun: { id: "r1", status: "running", revision: 6 } })),
      run: vi.fn(async () => ({ runId: "r1", conversationId: "c1", status: "running", revision: 6, eventCursor: "snap" })),
      decideApproval: vi.fn(async () => ({})),
      async *events() { for (const [i, event] of events.entries()) yield { cursor: `c${event.sequence}-${i}`, event }; await new Promise(() => undefined); },
    };
    const driver = new HttpChatDriver(api as unknown as ViperClient, { reconnectDelaysMs: [0, 0], newId: () => `id${++seq}`, streamDelayMs: 0 });
    await driver.open("c1");
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(driver.getState().approval).toBeNull();
    expect(driver.getState().status).toBe("running");
    await driver.decideApproval("accept");
    expect(api.decideApproval).not.toHaveBeenCalled();

    const queue = new ApprovalQueue();
    queue.offer(approval("ap1")); queue.offer(approval("ap2"));
    expect(queue.settle("t-ap1")?.approvalId).toBe("ap2");
    expect(queue.settle("t-ap2")).toBeNull();
    expect(queue.settle("t-unknown")).toBeUndefined();
  });
});
