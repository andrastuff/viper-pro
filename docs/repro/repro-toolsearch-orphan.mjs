// Repro: Anthropic native Tool Search replay pair split across two assistant turns.
// planNativeSearch only loads replays for the last 32 tool-call turns; when the turn holding
// server_tool_use leaves that window but the next turn (holding tool_search_tool_result) stays,
// the request carries an orphan tool_search_tool_result -> Anthropic 400.
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

const engine = process.argv[2] === undefined ? new URL("../../apps/core/node_modules/viper-engine/dist/adapters/models/anthropic/", import.meta.url)
  : pathToFileURL(path.resolve(process.argv[2]) + path.sep);
const { planNativeSearch } = await import(new URL("tool-search.js", engine));
const { turnReplayKey } = await import(new URL("tool-search-replay.js", engine));
const { toAnthropicParams } = await import(new URL("to-request.js", engine));
const { AssistantReplayCache } = await import(new URL("replay-cache.js", engine));

const tools = Array.from({ length: 31 }, (_, i) => ({ name: i === 0 ? "viper__search_tools" : i === 1 ? "os__os_grep" : `os__tool_${i}`, inputSchema: { type: "object", properties: {} } }));
tools.push({ name: "os__os_shell_exec", inputSchema: { type: "object", properties: {} } });

function build(turns) {
  const messages = [{ role: "system", id: "s", content: [{ type: "text", text: "sys" }] }, { role: "user", id: "u", content: [{ type: "text", text: "go" }] }];
  for (let i = 1; i <= turns; i++) {
    const name = i === 2 ? "os__os_shell_exec" : "os__os_grep";
    messages.push({ role: "assistant", id: `a${i}`, content: [], toolCalls: [{ id: `toolu_${i}`, name, arguments: {} }] });
    messages.push({ role: "tool", id: `t${i}`, toolCallId: `toolu_${i}`, outcome: "success", content: [{ type: "text", text: "ok" }] });
  }
  return { runId: "run-x", modelCallId: "mc", model: "claude-sonnet-5-5", conversationId: "c", scope: { appId: "a", actorId: "x" }, messages, tools, maxOutputTokens: 1000 };
}
// Real shape seen in DB: turn 1 = [thinking, server_tool_use S, tool_use], turn 2 = [tool_search_tool_result S, tool_use...]
const blocksFor = { 1: [{ type: "server_tool_use", id: "srvtoolu_S", name: "tool_search_tool_regex", input: { pattern: "shell" } }, { type: "tool_use", id: "toolu_1", name: "os__os_grep", input: {} }],
  2: [{ type: "tool_search_tool_result", tool_use_id: "srvtoolu_S", content: { type: "tool_search_tool_search_result", tool_references: [{ type: "tool_reference", tool_name: "os__os_shell_exec" }] } }, { type: "tool_use", id: "toolu_2", name: "os__os_shell_exec", input: {} }] };

for (const turns of [32, 33]) {
  const req = build(turns);
  const store = new Map();
  for (const i of [1, 2]) store.set(turnReplayKey(req, req.messages.find(m => m.id === `a${i}`)), blocksFor[i]);
  const native = await planNativeSearch(req, { eagerNames: ["os__os_grep"], replay: { loadMany: async keys => new Map(keys.filter(k => store.has(k)).map(k => [k, store.get(k)])) } });
  assert.ok(native, "search should remain enabled for the large catalog");
  const params = toAnthropicParams(req, { effort: "medium" }, new AssistantReplayCache(), native);
  const seen = new Set(); let orphan = null;
  params.messages.forEach((m, mi) => (Array.isArray(m.content) ? m.content : []).forEach((b, bi) => {
    if (b.type === "server_tool_use") seen.add(b.id);
    if (b.type === "tool_search_tool_result" && !seen.has(b.tool_use_id)) orphan ??= `messages.${mi}.content.${bi}`;
  }));
  console.log(`turns=${turns} replayedTurns=${native.replay.size} orphan_tool_search_tool_result=${orphan ?? "none"}`);
  assert.equal(orphan, null);
  assert.equal(native.replay.size, turns === 32 ? 2 : 0);
  assert.equal(params.tools.find(tool => tool.name === "os__os_shell_exec")?.defer_loading === true, turns === 32);
}
