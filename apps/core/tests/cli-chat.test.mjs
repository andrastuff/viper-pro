import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import test from "node:test";
import { localCommand, runInteractiveChat } from "../src/cli/chat.ts";

const profile = { profile: "work", homeDir: "/h/work" };
function capture(fn) {
  const out = [], err = [], log = console.log, error = console.error;
  console.log = (...a) => out.push(a.join(" ")); console.error = (...a) => err.push(a.join(" "));
  return Promise.resolve(fn()).finally(() => { console.log = log; console.error = error; }).then(() => ({ out: out.join("\n"), err: err.join("\n") }));
}

test("local commands: exit, clear (drops the conversation), help, profile, and anything else is sent", async () => {
  const state = { conversationId: "c1" };
  assert.equal(localCommand("/exit", state, profile), "exit");
  assert.equal(localCommand("/quit", state, profile), "exit");
  const shown = await capture(() => { assert.equal(localCommand("/clear", state, profile), "handled"); });
  assert.equal(state.conversationId, undefined); assert.match(shown.out, /direset/);
  assert.match((await capture(() => localCommand("/help", state, profile))).out, /\/profile/);
  assert.match((await capture(() => localCommand("/profile", state, profile))).out, /Profile: work \(\/h\/work\)/);
  assert.equal(localCommand("halo", state, profile), "send");
  assert.equal(localCommand("/unknown", state, profile), "send");
});

test("interactive loop: sends messages with auth and the conversation id, prints replies and HTTP errors, stops on /exit", async () => {
  const calls = []; const realFetch = globalThis.fetch; const stdin = process.stdin;
  const input = new PassThrough();
  Object.defineProperty(process, "stdin", { value: input, configurable: true });
  let n = 0;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), auth: init.headers.authorization, body: JSON.parse(init.body) });
    return ++n === 1 ? Response.json({ conversationId: "c-7", reply: "Halo!" }) : new Response("limit", { status: 429 });
  };
  try {
    const run = capture(() => runInteractiveChat({ baseUrl: "http://core:1/", token: "tok", profile: "work" }));
    for (const line of ["halo", "", "lagi", "/exit"]) { await new Promise((resolve) => setTimeout(resolve, 30)); input.write(line + "\n"); } // one line per prompt
    const shown = await run;
    assert.deepEqual(calls.map((c) => c.body), [{ message: "halo" }, { message: "lagi", conversationId: "c-7" }]);
    assert.equal(calls[0].url, "http://core:1/api/v1/chat");
    assert.equal(calls[0].auth, "Bearer tok");
    assert.match(shown.out, /Halo!/); assert.match(shown.err, /\[HTTP 429\] limit/);
  } finally { globalThis.fetch = realFetch; Object.defineProperty(process, "stdin", { value: stdin, configurable: true }); }
});
