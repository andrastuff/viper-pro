import { describe, expect, it } from "vitest";
import { parseChart } from "./parse";
import { withChartResults } from "./messages";
import { toolActivity, withToolResult, messagesFromHistory, runFailure } from "@/lib/chat/http-mapping";
import type { ChatMessage } from "@/lib/chat/types";
import type { PublicMessage } from "@/lib/viper/types";
const chart = { kind: "viper_chart_v1", chartType: "bar", title: "Revenue", labels: ["Jan", "Feb"], series: [{ name: "Sales", values: [10, 20] }] };
const assistant: ChatMessage = { id: "a", role: "assistant", text: "", streaming: false, createdAt: 1, tools: [toolActivity("call", "os__skill_execute")] };
const result: Extract<PublicMessage, { role: "tool" }> = { id: "r", role: "tool", toolCallId: "call", outcome: "success",
  content: [{ type: "json", data: { kind: "viper_skill_result_v1", parsedOutput: { charts: [chart] } } }] };
describe("typed tool chart boundary", () => {
  it("validates finite bounded series and rejects malformed/malicious structure", () => {
    expect(parseChart(chart)?.series[0]?.values).toEqual([10, 20]);
    for (const raw of [{ ...chart, labels: Array(201).fill("x") }, { ...chart, chartType: "html" },
      { ...chart, series: [{ name: "x", values: [Infinity, 1] }] }, { ...chart, series: [{ name: "x", values: [1] }] }]) expect(parseChart(raw)).toBeNull();
  });
  it("uses only paired successful tool evidence and deduplicates canonical replay", () => {
    const once = withToolResult(assistant, result); expect(once.charts).toHaveLength(1);
    expect(withToolResult(once, result).charts).toHaveLength(1);
    expect(withChartResults(assistant, { ...result, outcome: "error" }).charts).toBeUndefined();
    expect(withChartResults({ ...assistant, tools: [] }, result).charts).toBeUndefined();
  });
  it("restores tool charts from history without requiring the model to repeat JSON or URLs", () => {
    const messages = messagesFromHistory([{ id: "a", role: "assistant", content: [], toolCalls: [{ id: "call", name: "os__skill_execute", arguments: {} }] }, result]);
    expect(messages[0]?.charts?.[0]?.spec.title).toBe("Revenue");
  });
  it("distinguishes a deadline from prompt length, preserving old-engine fallback", () => {
    expect(runFailure({ code: "BUDGET_EXCEEDED", message: "limit", limit: "deadline_exceeded" }).message).toContain("Waktu eksekusi");
    expect(runFailure({ code: "BUDGET_EXCEEDED", message: "limit" }).message).toContain("anggaran");
  });
});
