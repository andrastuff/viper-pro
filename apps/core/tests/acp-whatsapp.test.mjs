import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { handleAcpRequest } from "../src/cli/acp.ts";
import { WhatsAppChannelAdapter } from "../src/channels/whatsapp-adapter.ts";

test("ACP: initialize, session/new, session/prompt, session/cancel, errors and unknown methods", async () => {
  const cancelled = [], prompts = [];
  const deps = { agentName: "viper", runPrompt: async (input) => { prompts.push(input); return { text: `jawab ${input.prompt}` }; }, cancelSession: async (id) => { cancelled.push(id); } };

  const init = await handleAcpRequest({ method: "initialize", id: 1 }, deps);
  assert.deepEqual(init, { jsonrpc: "2.0", id: 1, result: { protocolVersion: 1, agentInfo: { name: "viper", version: "0.1.0" }, capabilities: { prompt: true, cancel: true } } });
  assert.equal((await handleAcpRequest({ method: "initialize", id: 2 }, { runPrompt: deps.runPrompt })).result.capabilities.cancel, false);

  assert.match((await handleAcpRequest({ method: "session/new", id: 3 }, deps)).result.sessionId, /^acp-\d+$/);
  assert.equal((await handleAcpRequest({ method: "session/new", id: 4 }, { ...deps, createSession: async () => "s-9" })).result.sessionId, "s-9");

  const ok = await handleAcpRequest({ method: "session/prompt", id: 5, params: { sessionId: "s1", prompt: "halo" } }, deps);
  assert.deepEqual(ok.result, { stopReason: "end_turn", text: "jawab halo" });
  await handleAcpRequest({ method: "session/prompt", id: 6, params: { prompt: "tanpa sesi" } }, deps);
  assert.deepEqual(prompts, [{ sessionId: "s1", prompt: "halo" }, { sessionId: "default", prompt: "tanpa sesi" }]);
  assert.deepEqual((await handleAcpRequest({ method: "session/prompt", id: 7, params: { prompt: "   " } }, deps)).error, { code: -32602, message: "Missing params.prompt" });
  assert.equal((await handleAcpRequest({ method: "session/prompt", id: 8 }, deps)).error.code, -32602);

  assert.deepEqual((await handleAcpRequest({ method: "session/cancel", id: 9, params: { sessionId: "s1" } }, deps)).result, { cancelled: true });
  await handleAcpRequest({ method: "session/cancel", id: 10 }, deps);
  assert.deepEqual(cancelled, ["s1", "default"]);

  assert.deepEqual((await handleAcpRequest({ method: "nope", id: 11 }, deps)).error, { code: -32601, message: "Method not found: nope" });
  assert.equal((await handleAcpRequest({ method: "constructor", id: 12 }, deps)).error.code, -32601, "inherited object keys are not methods");
  assert.equal((await handleAcpRequest({ method: "nope" }, deps)).id, null);

  const boom = await handleAcpRequest({ method: "session/prompt", id: 13, params: { prompt: "x" } }, { runPrompt: async () => { throw new Error("model down"); } });
  assert.deepEqual(boom.error, { code: -32000, message: "model down" });
});

test("WhatsApp bridge: text and media payloads, bridge errors, missing token and network failure", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "viper-wa-"));
  try {
    const tokenPath = path.join(dir, "bridge.token");
    const calls = []; let reply = { status: 200, body: { ok: true, id: "m1" } };
    const fetcher = async (url, init) => { calls.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) }); return Response.json(reply.body, { status: reply.status }); };
    const wa = new WhatsAppChannelAdapter({ bridgeUrl: "http://bridge", tokenPath, fetcher });
    const target = { channel: "whatsapp", chatId: "62812@c.us" };

    assert.deepEqual(await wa.sendMessage(target, { text: "halo" }), { ok: false, error: "bridge.token missing" });
    fs.writeFileSync(tokenPath, "tok-1\n");

    assert.deepEqual(await wa.sendMessage(target, { text: "halo" }), { ok: true, id: "m1" });
    assert.deepEqual(calls[0], { url: "http://bridge/send", headers: { "content-type": "application/json", "x-bridge-token": "tok-1" }, body: { chatId: "62812@c.us", text: "halo" } });

    await wa.sendMessage(target, { text: "", mediaPath: "/tmp/a.pdf", caption: "Invoice" });
    assert.deepEqual([calls[1].url, calls[1].body], ["http://bridge/send-media", { chatId: "62812@c.us", filePath: "/tmp/a.pdf", caption: "Invoice" }]);
    await wa.sendMessage(target, { text: "", mediaPath: "/tmp/b.pdf" });
    assert.deepEqual(calls[2].body, { chatId: "62812@c.us", filePath: "/tmp/b.pdf" }, "no empty caption");

    reply = { status: 200, body: { ok: false, error: "not connected" } };
    assert.deepEqual(await wa.sendMessage(target, { text: "x" }), { ok: false, error: "not connected" });
    reply = { status: 502, body: {} };
    assert.deepEqual(await wa.sendMessage(target, { text: "x" }), { ok: false, error: "HTTP 502" });
    reply = { status: 200, body: { ok: true } };
    assert.deepEqual(await wa.sendMessage(target, { text: "x" }), { ok: true }, "no id when the bridge sends none");

    const down = new WhatsAppChannelAdapter({ bridgeUrl: "http://bridge", tokenPath, fetcher: async () => { throw new Error("ECONNREFUSED"); } });
    assert.deepEqual(await down.sendMessage(target, { text: "x" }), { ok: false, error: "ECONNREFUSED" });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
