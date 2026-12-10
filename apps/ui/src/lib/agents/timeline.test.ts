import { describe, expect, it } from "vitest";
import { buildSubAgentSteps, collectSubAgentRuns, subAgentElapsed } from "./timeline";
import type { ToolActivity } from "@/lib/chat/types";

describe("sub-agent timeline helpers", () => {
  it("collects spawned runs in order and merges wait report, tokens, and timestamps", () => {
    const tools: ToolActivity[] = [
      {
        id: "sp1", name: "agent_spawn", title: "Agent spawn", status: "succeeded", startedAt: 1000, endedAt: 1050,
        arguments: { task: "Inspect guards" },
        resultData: { agent: { id: "a1", key: "guards", profile: "explorer", status: "queued" } },
      },
      {
        id: "wt1", name: "agent_wait", title: "Agent wait", status: "succeeded", startedAt: 1100, endedAt: 9000,
        resultData: { reports: [{ id: "a1", key: "guards", profile: "explorer", status: "completed", report: "All clear", model: "qwen3", tokens: 1200 }] },
      },
    ];
    const runs = collectSubAgentRuns(tools);
    expect(runs).toEqual([
      {
        id: "a1", key: "guards", profile: "explorer", initialStatus: "queued",
        task: "Inspect guards", startedAt: 1000, settledStatus: "completed",
        report: "All clear", model: "qwen3", tokens: 1200, endedAt: 9000,
      },
    ]);
    expect(subAgentElapsed(runs[0]!, undefined, "completed", false, 15000)).toBe("8 s");
  });

  it("groups tool.started and tool.completed into one step and ignores noisy lifecycle chatter", () => {
    const steps = buildSubAgentSteps([
      { id: "e1", kind: "run.started", at: 1000 },
      { id: "e2", kind: "step.started", at: 1010 },
      { id: "e3", kind: "tool.started", tool: "os_file_read", at: 1100 },
      { id: "e4", kind: "tool.completed", tool: "os_file_read", at: 1600 },
      { id: "e5", kind: "step.started", at: 1610 },
      { id: "e6", kind: "tool.started", tool: "os_shell_exec", at: 1700 },
      { id: "e7", kind: "approval.required", at: 1800 },
    ]);
    expect(steps).toEqual([
      { kind: "tool", id: "e3", tool: "os_file_read", title: "Read", status: "succeeded", startedAt: 1100, endedAt: 1600 },
      { kind: "tool", id: "e6", tool: "os_shell_exec", title: "Shell", status: "running", startedAt: 1700 },
      { kind: "notice", id: "e7", eventType: "approval.required", tone: "warning", at: 1800 },
    ]);
  });

  it("correlates tool.completed without payload.tool by toolCallId and closes unfinished tools on run.completed", () => {
    const steps = buildSubAgentSteps([
      { id: "e1", kind: "tool.started", tool: "os_grep", toolCallId: "c1", at: 1000 },
      { id: "e2", kind: "tool.started", tool: "os_file_read", toolCallId: "c2", at: 1010 },
      { id: "e3", kind: "tool.completed", toolCallId: "c1", at: 1036 },
      { id: "e4", kind: "run.completed", at: 1200 },
    ]);
    expect(steps).toEqual([
      { kind: "tool", id: "e1", tool: "os_grep", toolCallId: "c1", title: "Grep", status: "succeeded", startedAt: 1000, endedAt: 1036 },
      { kind: "tool", id: "e2", tool: "os_file_read", toolCallId: "c2", title: "Read", status: "succeeded", startedAt: 1010 },
    ]);
  });
});
