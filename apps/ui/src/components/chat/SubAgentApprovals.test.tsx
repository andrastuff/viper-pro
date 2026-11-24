import { describe, expect, it } from "vitest";
import type { ChatMessage, ToolActivity } from "@/lib/chat/types";
import { childAgents, childApprovals } from "./SubAgentApprovals";

const spawn = (id: string, profile: string): ToolActivity =>
  ({ id: `t-${id}`, name: "agent_spawn", title: "agent_spawn", status: "succeeded", resultData: { agent: { id, key: id, profile, status: "queued" } } });
const message = { tools: [spawn("run-a", "tester"), spawn("run-b", "explorer"),
  { id: "x", name: "os_file_read", title: "read", status: "succeeded" }] } as unknown as ChatMessage;

describe("SubAgentApprovals", () => {
  it("finds the sub-agent runs started in an answer", () => {
    expect(childAgents(message)).toEqual([{ id: "run-a", profile: "tester" }, { id: "run-b", profile: "explorer" }]);
  });

  it("collects pending approvals of sub-agent runs and skips runs that cannot be read", async () => {
    const view = { approvalId: "ap1", status: "pending", revision: 1 };
    const client = { run: async (id: string) => {
      if (id === "run-b") throw new Error("gone");
      return { pendingApprovals: [view, { ...view, approvalId: "ap2", status: "accepted" }] };
    } } as never;
    const found = await childApprovals(client, childAgents(message));
    expect(found.map((item) => [item.profile, item.view.approvalId])).toEqual([["tester", "ap1"]]);
  });
});
