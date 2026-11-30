import test from "node:test";
import assert from "node:assert/strict";
import { ffmpegArgs, scriptDuration, MAX_RECORD_MS, recordPage } from "../src/browser/record.ts";
import { OS_REGISTRY } from "../src/tools/os/registry/index.ts";
import { NATIVE_EXECUTION_TOOLS } from "../src/sandbox/policy.ts";
import { permittedOsTool } from "../src/workspace/access.ts";

test("browser_record: registered for users, native-execution gated, action schema strict", () => {
  const tool = OS_REGISTRY.find(t => t.name === "browser_record");
  assert.ok(tool);
  assert.ok(NATIVE_EXECUTION_TOOLS.has("browser_record"), "spawns ffmpeg: blocked when Docker isolation is mandatory");
  assert.ok(permittedOsTool("browser_record", false));
  assert.ok(tool.schema.safeParse({ htmlPath: "a.html", actions: [{ type: "scroll", to: "bottom", durationMs: 4000 }, { type: "hover", selector: "#x" }] }).success);
  assert.ok(!tool.schema.safeParse({ url: "https://x.test", actions: [{ type: "eval", code: "1" }] }).success, "no arbitrary script action");
  assert.ok(!tool.schema.safeParse({ url: "https://x.test", width: 5000 }).success);
});

test("browser_record: script time is bounded and ffmpeg output is constant-fps H.264 trimmed past page load", async () => {
  assert.equal(scriptDuration([{ type: "wait", ms: 1000 }, { type: "scroll", to: "top" }, { type: "click", selector: "a" }]), 1000 + 3000 + 400);
  await assert.rejects(recordPage({ htmlPath: "x.html", actions: [{ type: "wait", ms: MAX_RECORD_MS + 1 }] }), /limit is 120000/);
  const args = ffmpegArgs("in.webm", "out.mp4", 1234, 30, 1080, 1920);
  assert.deepEqual(args.slice(args.indexOf("-ss"), args.indexOf("-ss") + 2), ["-ss", "1.234"]);
  assert.match(args[args.indexOf("-vf") + 1], /^fps=30,scale=1080:1920/);
  assert.ok(args.includes("libx264") && args.includes("+faststart") && args.includes("-an"));
});
