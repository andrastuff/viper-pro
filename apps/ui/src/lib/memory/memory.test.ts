import { describe, expect, it, vi } from "vitest";
import { createViperClient } from "@/lib/viper/client";
import { withMemorySuggestion } from "./suggestions";
import { validMemory } from "./service";
import { messagesFromHistory, toolActivity } from "@/lib/chat/http-mapping";
import type { ChatMessage } from "@/lib/chat/types";
import type { PublicMessage } from "@/lib/viper/types";

const assistant: ChatMessage = { id: "a", role: "assistant", text: "", streaming: false, createdAt: 1,
  tools: [toolActivity("call", "viper_memory_suggest", "succeeded")] };
const result: PublicMessage = { id: "result", role: "tool", toolCallId: "call", outcome: "success", content: [
  { type: "json", data: { kind: "viper_memory_suggestion_v1", text: "Laporan singkat", reason: "Permintaan pengguna", saved: false } },
] };

describe("memory boundary", () => {
  it("uses scoped bearer API, encodes IDs/query and keeps retry/revision fields", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({}));
    const api = createViperClient({ baseUrl: "/viper-api", getToken: () => "fixture", fetch }).memory;
    await api.list("a & b");
    await api.save({ requestId: "retry", text: "Saya suka ringkasan" });
    await api.save({ requestId: "edit", text: "Rinci", noteId: "a/b", expectedRevision: 3 });
    await api.delete({ schemaVersion: 1, noteId: "a/b", revision: 4, status: "active", trust: "user_asserted", createdAt: 1, updatedAt: 1 }, "delete");
    expect(fetch.mock.calls.map(call => call[0])).toEqual(["/viper-api/api/v1/memory?query=a%20%26%20b", "/viper-api/api/v1/memory",
      "/viper-api/api/v1/memory/a%2Fb/correct", "/viper-api/api/v1/memory/a%2Fb/delete"]);
    expect(JSON.parse(String(fetch.mock.calls[2]![1]?.body))).toEqual({ requestId: "edit", text: "Rinci", expectedRevision: 3 });
    expect(new Headers(fetch.mock.calls[0]![1]?.headers).get("authorization")).toBe("Bearer fixture");
  });
  it("accepts only successful canonical tool results and deduplicates SSE replay", () => {
    const once = withMemorySuggestion(assistant, result);
    expect(once.memorySuggestions).toEqual([{ id: "result", text: "Laporan singkat", reason: "Permintaan pengguna" }]);
    expect(withMemorySuggestion(once, result).memorySuggestions).toHaveLength(1);
    expect(withMemorySuggestion({ ...assistant, tools: [toolActivity("call", "mcp__viper_memory_suggest")] }, result).memorySuggestions).toBeUndefined();
    expect(withMemorySuggestion({ ...assistant, tools: [] }, result).memorySuggestions).toBeUndefined();
    expect(withMemorySuggestion(assistant, { ...result, outcome: "error" }).memorySuggestions).toBeUndefined();
  });
  it("restores pending review from history without writing memory", () => {
    const history = messagesFromHistory([{ id: "a", role: "assistant", content: [], toolCalls: [{ id: "call", name: "viper_memory_suggest", arguments: {} }] }, result]);
    expect(history[0]?.memorySuggestions).toHaveLength(1);
  });
  it("enforces a UTF-8 byte cap rather than only counting characters", () => {
    expect(validMemory(" ")).toBe(false);
    expect(validMemory("😀".repeat(2048))).toBe(true);
    expect(validMemory("😀".repeat(2049))).toBe(false);
  });
});
