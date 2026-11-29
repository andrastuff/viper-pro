import assert from "node:assert/strict";
import test from "node:test";
import { CloudSandboxEngine } from "../src/sandbox/cloud-engine.ts";

const reply = (body, init) => async () => Response.json(body, init);
const recording = (answer) => { const calls = []; return { calls, fetcher: async (url, init) => { calls.push({ url, init }); return answer(); } }; };

test("cloud sandbox: needs an endpoint, https (or localhost), and reports HTTP failures", async () => {
  const saved = { url: process.env.VIPER_CLOUD_SANDBOX_URL, token: process.env.VIPER_CLOUD_SANDBOX_TOKEN };
  delete process.env.VIPER_CLOUD_SANDBOX_URL; delete process.env.VIPER_CLOUD_SANDBOX_TOKEN;
  try {
    const engine = new CloudSandboxEngine(reply({}));
    await assert.rejects(engine.execute({ command: "ls" }), /no cloudConfig\.endpoint or VIPER_CLOUD_SANDBOX_URL/);
    await assert.rejects(engine.execute({ command: "ls", cloudConfig: { endpoint: "" } }), /no cloudConfig\.endpoint/);
    await assert.rejects(engine.execute({ command: "ls", cloudConfig: { endpoint: "http://evil.example.com/run" } }), /must use https/);
    await assert.rejects(engine.execute({ command: "ls", cloudConfig: { endpoint: "not a url" } }));
    for (const ok of ["http://localhost:9000/run", "http://127.0.0.1:9000/run", "https://runner.example.com/run"]) {
      await new CloudSandboxEngine(reply({ stdout: "x" })).execute({ command: "ls", cloudConfig: { endpoint: ok } });
    }
    const down = new CloudSandboxEngine(async () => new Response("quota exceeded ".repeat(40), { status: 429 }));
    await assert.rejects(down.execute({ command: "ls", cloudConfig: { endpoint: "https://r.example.com" } }), (e) => /HTTP 429/.test(e.message) && e.message.length < 300);
  } finally { for (const [k, v] of Object.entries({ VIPER_CLOUD_SANDBOX_URL: saved.url, VIPER_CLOUD_SANDBOX_TOKEN: saved.token })) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
});

test("cloud sandbox: request body and headers, result mapping, defaults, and environment fallback", async () => {
  const saved = { url: process.env.VIPER_CLOUD_SANDBOX_URL, token: process.env.VIPER_CLOUD_SANDBOX_TOKEN };
  try {
    const full = recording(async () => Response.json({ stdout: "out", stderr: "err", exitCode: 3, timedOut: true, sandboxId: "sb-1" }));
    const result = await new CloudSandboxEngine(full.fetcher).execute({ command: "make", cwd: "/work", timeoutMs: 5000, cloudConfig: { endpoint: "https://r.example.com/run", token: "tok", provider: "modal" } });
    assert.equal(full.calls[0].url, "https://r.example.com/run");
    assert.equal(full.calls[0].init.method, "POST");
    assert.deepEqual(full.calls[0].init.headers, { "content-type": "application/json", authorization: "Bearer tok" });
    assert.deepEqual(JSON.parse(full.calls[0].init.body), { command: "make", cwd: "/work", timeoutMs: 5000, provider: "modal" });
    assert.deepEqual({ ...result, durationMs: 0 }, { engine: "cloud", command: "make", stdout: "out", stderr: "err", exitCode: 3, durationMs: 0, timedOut: true, cancelled: false, sandboxed: true, containerId: "sb-1" });

    const bare = recording(async () => Response.json({}));
    const plain = await new CloudSandboxEngine(bare.fetcher).execute({ command: "ls", cloudConfig: { endpoint: "https://r.example.com" } });
    assert.deepEqual(bare.calls[0].init.headers, { "content-type": "application/json" }, "no auth header without a token");
    assert.deepEqual(JSON.parse(bare.calls[0].init.body), { command: "ls", timeoutMs: 60000 }, "default timeout, no cwd/provider");
    assert.deepEqual([plain.stdout, plain.stderr, plain.exitCode, plain.timedOut, "containerId" in plain], ["", "", 0, false, false]);

    process.env.VIPER_CLOUD_SANDBOX_URL = "https://env.example.com/run"; process.env.VIPER_CLOUD_SANDBOX_TOKEN = "envtok";
    const env = recording(async () => Response.json({ exitCode: "bad" }));
    const viaEnv = await new CloudSandboxEngine(env.fetcher).execute({ command: "ls" });
    assert.equal(env.calls[0].url, "https://env.example.com/run");
    assert.equal(env.calls[0].init.headers.authorization, "Bearer envtok");
    assert.equal(viaEnv.exitCode, 0, "a non-numeric exit code becomes 0");
    const explicit = recording(async () => Response.json({}));
    await new CloudSandboxEngine(explicit.fetcher).execute({ command: "ls", cloudConfig: { endpoint: "https://own.example.com" } });
    assert.equal(explicit.calls[0].url, "https://own.example.com/", "explicit config wins over the environment");
    assert.equal(explicit.calls[0].init.headers.authorization, undefined);
  } finally { for (const [k, v] of Object.entries({ VIPER_CLOUD_SANDBOX_URL: saved.url, VIPER_CLOUD_SANDBOX_TOKEN: saved.token })) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
});

test("cloud sandbox: the caller's abort signal cancels the request", async () => {
  const controller = new AbortController();
  const engine = new CloudSandboxEngine((url, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted")))));
  const pending = engine.execute({ command: "sleep", signal: controller.signal, cloudConfig: { endpoint: "https://r.example.com" } });
  controller.abort();
  await assert.rejects(pending, /abort/);
});
