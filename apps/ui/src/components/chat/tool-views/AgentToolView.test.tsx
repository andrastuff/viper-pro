import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n";
import type { ToolActivity } from "@/lib/chat/types";
import { AgentToolView, agentResult, formatTokens, isAgentTool } from "./AgentToolView";

const tool = (name: string, resultData: unknown, args: Record<string, unknown> = {}): ToolActivity =>
  ({ id: "t1", name, title: name, status: "succeeded", arguments: args, resultData });

describe("AgentToolView", () => {
  it("recognizes only the engine's sub-agent tools", () => {
    expect(isAgentTool(tool("agent_wait", {}))).toBe(true);
    expect(isAgentTool(tool("os_file_read", {}))).toBe(false);
  });

  it("reads spawn, wait, status and cancel results and ignores malformed entries", () => {
    expect(agentResult(tool("agent_spawn", { agent: { id: "r1", key: "files", profile: "explorer", status: "queued" } })).agents).toHaveLength(1);
    const wait = agentResult(tool("agent_wait", { reports: [{ id: "r1", key: "a", profile: "explorer", status: "completed", report: "7 files" }, { nope: 1 }], stillRunning: 1 }));
    expect(wait.agents.map((agent) => agent.report)).toEqual(["7 files"]);
    expect(wait.stillRunning).toBe(1);
    expect(agentResult(tool("agent_spawn", { error: "AGENT_LIMIT_REACHED: wait first" })).error).toMatch(/LIMIT/);
  });

  it("shows reports with status and the waiting note", () => {
    render(<I18nProvider><AgentToolView tool={tool("agent_wait", { reports: [{ id: "r1", key: "tests", profile: "tester", status: "failed", report: "2 tests fail" }], stillRunning: 2 })} /></I18nProvider>);
    expect(screen.getByText("tester")).toBeTruthy();
    expect(screen.getByText("2 tests fail")).toBeTruthy();
    expect(screen.getByTestId("agent-tool-view").textContent).toMatch(/2/);
  });

  it("shows each sub-agent's model and tokens and the total", () => {
    expect(formatTokens(41601, "en")).toBe("41.6K");
    const { container } = render(<I18nProvider><AgentToolView tool={tool("agent_wait", { reports: [
      { id: "r1", key: "layout", profile: "explorer", status: "completed", report: "ok", model: "qwen3.8-flash", tokens: 41601 },
      { id: "r2", key: "review", profile: "reviewer", status: "completed", report: "ok", model: "deepseek-v4-pro-0813", tokens: 42311 }] })} /></I18nProvider>);
    const text = container.textContent ?? "";
    expect(text).toMatch(/qwen3.8-flash/);
    expect(text).toMatch(/deepseek-v4-pro-0813/);
    expect(text).toMatch(/83[.,]9/);
  });
});
