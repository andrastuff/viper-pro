import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CpuProfileTrigger, cpuProfilerEnabled } from "../src/runtime/cpu-profiler.ts";

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
async function until(condition, ms = 5000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) { if (await condition()) return true; await sleep(10); }
  return false;
}

function profileFixtureWork() {
  const start = process.cpuUsage();
  let value = 0;
  let elapsed;
  do {
    for (let index = 0; index < 10_000; index += 1) value += Math.sqrt(value + 1);
    const { user, system } = process.cpuUsage(start);
    elapsed = user + system;
  } while (elapsed < 150_000);
  return value;
}

test("the profiler is off unless explicitly enabled", () => {
  assert.equal(cpuProfilerEnabled({}), false);
  assert.equal(cpuProfilerEnabled({ VIPER_CPU_PROFILE: "0" }), false);
  for (const value of ["1", "true", "ON", " yes "]) assert.equal(cpuProfilerEnabled({ VIPER_CPU_PROFILE: value }), true);
});

test("start and stop trigger files produce one valid cpuprofile that shows a busy loop", async () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "viper-cpuprofile-")), "profile");
  const events = [];
  const trigger = new CpuProfileTrigger(dir, { pollMs: 15, log: event => events.push(event) });
  trigger.begin();
  try {
    assert.equal(trigger.running, false);
    fs.writeFileSync(path.join(dir, "stop"), "");
    await sleep(60);
    assert.equal(fs.existsSync(path.join(dir, "stop")), true, "stop without a running profile is left alone");
    fs.rmSync(path.join(dir, "stop"));

    fs.writeFileSync(path.join(dir, "start"), "");
    assert.ok(await until(() => trigger.running), "profile started");
    assert.equal(fs.existsSync(path.join(dir, "start")), false, "the trigger file is consumed");

    assert.ok(profileFixtureWork() > 0);

    fs.writeFileSync(path.join(dir, "stop"), "");
    assert.ok(await until(() => events.some(event => event.state === "written")), "profile written");
    assert.equal(trigger.running, false);
    const file = fs.readdirSync(dir).find(name => name.endsWith(".cpuprofile"));
    const profile = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
    assert.ok(profile.nodes.some(node => node.callFrame.functionName === "profileFixtureWork"), "the busy function appears in the profile");
    assert.ok(profile.samples.length > 0 && profile.samples.length === profile.timeDeltas.length);
    assert.deepEqual(events.map(event => event.state), ["started", "written"]);
    assert.ok(!JSON.stringify(events).includes(dir), "log lines name the file, not the directory");
  } finally { await trigger.end(); }
});

test("a profile still running at shutdown is written, and begin() twice is harmless", async () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "viper-cpuprofile-")), "profile");
  const trigger = new CpuProfileTrigger(dir, { pollMs: 15, log: () => undefined });
  trigger.begin(); trigger.begin();
  fs.writeFileSync(path.join(dir, "start"), "");
  assert.ok(await until(() => trigger.running));
  await trigger.end();
  assert.equal(trigger.running, false);
  assert.equal(fs.readdirSync(dir).filter(name => name.endsWith(".cpuprofile")).length, 1);
});

test("the maximum duration stops a forgotten profile", async () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "viper-cpuprofile-")), "profile");
  const trigger = new CpuProfileTrigger(dir, { pollMs: 15, maxDurationMs: 80, log: () => undefined });
  trigger.begin();
  try {
    fs.writeFileSync(path.join(dir, "start"), "");
    assert.ok(await until(() => fs.readdirSync(dir).some(name => name.endsWith(".cpuprofile"))));
    assert.equal(trigger.running, false);
  } finally { await trigger.end(); }
});
