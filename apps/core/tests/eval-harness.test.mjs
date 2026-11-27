import test from "node:test";
import assert from "node:assert/strict";
import { toAntigravityRequest } from "../src/models/antigravity/request.ts";
import { interpretAntigravityResponse } from "../src/models/antigravity/response.ts";
import { rewritePowerShellAndChain, findShellPitfall } from "../src/tools/os/shell-guard.ts";
import { parseBraveJson, parseTavilyJson, parseWikipediaJson, relevanceScore } from "../src/browser/search.ts";
import { notifyUserChannel } from "../src/channels/notify.ts";

test("eval harness: Antigravity handles media, unsigned calls, and cachedContentTokenCount", async () => {
  const req = await toAntigravityRequest({
    scope: { actorId: "eval", appId: "viper-pro" },
    conversationId: "eval-conv",
    maxOutputTokens: 128,
    tools: [],
    messages: [{
      role: "user",
      content: [
        { type: "text", text: "Analyze" },
        { type: "image", source: { kind: "inline", mediaType: "image/png", encoding: "base64", data: "AAAA" } },
      ],
    }],
  }, { load: async () => null });
  assert.equal(req.contents[0].parts[1].inlineData.mimeType, "image/png");

  const res = await interpretAntigravityResponse({
    response: {
      candidates: [{ finishReason: "STOP", content: { parts: [{ functionCall: { name: "os_info", args: {} } }] } }],
      usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 20, totalTokenCount: 1020, cachedContentTokenCount: 900 },
    },
  }, { actorId: "eval", appId: "viper-pro" }, "eval-conv", { save: async () => {} });
  assert.equal(res.decision.kind, "tool_calls");
  assert.equal(res.usage.cacheReadTokens, 900);
});

test("eval harness: PowerShell && rewrite preserves safety for ambiguous chains", () => {
  assert.ok(rewritePowerShellAndChain("win32", "powershell.exe", "echo 1 && echo 2"));
  assert.equal(rewritePowerShellAndChain("win32", "powershell.exe", "echo 1 && echo 2 || echo 3"), undefined);
  assert.ok(findShellPitfall("win32", "powershell.exe", "echo 1 && echo 2 || echo 3"));
});

test("eval harness: search parsers and relevance scoring work across API and Wikipedia fallbacks", () => {
  const brave = parseBraveJson(JSON.stringify({ web: { results: [{ title: "Viper Pro", url: "https://example.com", description: "agent" }] } }));
  const tavily = parseTavilyJson(JSON.stringify({ results: [{ title: "Viper Pro", url: "https://example.com", content: "agent" }] }));
  const wiki = parseWikipediaJson(JSON.stringify({ query: { search: [{ title: "Software agent", snippet: "autonomous agent" }] } }));
  assert.equal(brave.length, 1);
  assert.equal(tavily.length, 1);
  assert.ok(relevanceScore("autonomous agent", wiki) >= 0.5);
});

test("eval harness: notifyUserChannel routes email notifications cleanly when configured", async () => {
  const sent = [];
  const result = await notifyUserChannel({
    accounts: { byActorId: async () => ({ id: "acc-1" }), owner: async () => null },
    telegram: { connections: { get: async () => null } },
    email: { emails: { send: async (accountId, msg) => { sent.push({ accountId, subject: msg.subject }); } } },
  }, "actor-1", { channel: "email", title: "Eval Done", message: "All checks passed." });
  assert.deepEqual(result, { telegramSent: false, emailSent: true });
  assert.equal(sent[0]?.subject, "[Viper Pro] Eval Done");
});
