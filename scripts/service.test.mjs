// node --test scripts/service.test.mjs  (plain Node, no dependencies)
import assert from "node:assert/strict";
import test from "node:test";
import { inContainer, parseLsof, parseNetstat, parseSs } from "./lib/service-process.mjs";

test("parseNetstat finds LISTENING pids on the exact port (IPv4 and IPv6), ignores other ports and states", () => {
  const text = [
    "  Proto  Local Address          Foreign Address        State           PID",
    "  TCP    127.0.0.1:4400         0.0.0.0:0              LISTENING       23940",
    "  TCP    [::]:3100              [::]:0                 LISTENING       18000",
    "  TCP    127.0.0.1:44000        0.0.0.0:0              LISTENING       1",
    "  TCP    127.0.0.1:4400         127.0.0.1:52000        ESTABLISHED     23940",
    "  TCP    127.0.0.1:52000        127.0.0.1:4400         ESTABLISHED     555",
  ].join("\r\n");
  assert.deepEqual(parseNetstat(text, 4400), [23940]);
  assert.deepEqual(parseNetstat(text, 3100), [18000]);
  assert.deepEqual(parseNetstat(text, 5432), []);
});

test("parseSs reads pid= from ss -ltnpH on the exact port", () => {
  const text = [
    'LISTEN 0 511 0.0.0.0:4400 0.0.0.0:* users:(("node",pid=4321,fd=21))',
    'LISTEN 0 511 *:3100 *:* users:(("next-server",pid=99,fd=18),("node",pid=98,fd=18))',
    'LISTEN 0 511 0.0.0.0:44001 0.0.0.0:* users:(("x",pid=7,fd=3))',
  ].join("\n");
  assert.deepEqual(parseSs(text, 4400), [4321]);
  assert.deepEqual(parseSs(text, 3100), [99, 98]);
  assert.deepEqual(parseSs(text, 9999), []);
});

test("parseLsof dedupes pids and ignores noise", () => {
  assert.deepEqual(parseLsof("612\n612\n\n700\nabc\n"), [612, 700]);
});

test("container detection matches core: marker files, overridable by VIPER_CONTAINER", () => {
  assert.equal(inContainer({}, (file) => file === "/.dockerenv"), true);
  assert.equal(inContainer({}, (file) => file === "/run/.containerenv"), true);
  assert.equal(inContainer({}, () => false), false);
  assert.equal(inContainer({ VIPER_CONTAINER: "false" }, () => true), false);
  assert.equal(inContainer({ VIPER_CONTAINER: "true" }, () => false), true);
});

test("setEnvLine updates existing keys or appends missing ones", async () => {
  const { setEnvLine } = await import("./lib/model-cli.mjs");
  const initial = "FOO=bar\nVIPER_MODEL_PROVIDER=anthropic\n";
  const updated = setEnvLine(initial, "VIPER_MODEL_PROVIDER", "qwen");
  assert.equal(updated, "FOO=bar\nVIPER_MODEL_PROVIDER=qwen\n");

  const appended = setEnvLine(updated, "VIPER_MODEL_EFFORT", "high");
  assert.match(appended, /VIPER_MODEL_EFFORT=high/);
});
