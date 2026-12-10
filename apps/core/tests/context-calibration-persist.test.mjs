import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ContextCalibration, compactionCalibrationEnabled, contextCalibration } from "../src/models/context-calibration.ts";
import { FileCalibrationStore, sanitizeSamples } from "../src/models/context-calibration-store.ts";
import { resolveModelContextBudget } from "../src/models/context-window.ts";

const tempFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "viper-calibration-")), "state", "context-calibration.json");

test("the calibration flag is off unless explicitly enabled", () => {
  assert.equal(compactionCalibrationEnabled({}), false);
  assert.equal(compactionCalibrationEnabled({ VIPER_COMPACTION_CALIBRATION: "off" }), false);
  for (const value of ["1", "true", "ON", " yes "]) assert.equal(compactionCalibrationEnabled({ VIPER_COMPACTION_CALIBRATION: value }), true);
});

test("samples survive a restart: a new instance reads the persisted median", async () => {
  const file = tempFile();
  const first = new ContextCalibration();
  first.attachStore(new FileCalibrationStore(file));
  for (let i = 0; i < 3; i++) first.observe("anthropic", "m", 50_000, 95_000); // ratio 1.9
  await first.flush();
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["context-calibration.json"], "no temp file left behind");

  const second = new ContextCalibration();
  assert.equal(second.margin("anthropic", "m", 0.85), 0.85, "nothing known before the store is attached");
  second.attachStore(new FileCalibrationStore(file));
  assert.equal(second.margin("anthropic", "m", 0.85), first.margin("anthropic", "m", 0.85));
  assert.equal(second.margin("anthropic", "m", 0.85), 0.5);
});

test("without a store nothing is written and flush is a no-op", async () => {
  const calibration = new ContextCalibration();
  calibration.observe("anthropic", "m", 50_000, 95_000);
  await calibration.flush();
});

test("persisted data is validated: corrupt files and implausible ratios are ignored", () => {
  const file = tempFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "{ not json");
  assert.deepEqual(new FileCalibrationStore(file).load(), {});
  assert.deepEqual(sanitizeSamples(null), {});
  assert.deepEqual(sanitizeSamples({ samples: [1, 2] }), {});
  assert.deepEqual(sanitizeSamples({ samples: { good: [1.9, 2, "x", Number.NaN, 0.01, 99, 1.8, 1.7, 1.6, 1.5, 1.4], bad: "no", none: [0] } }),
    { good: [1.8, 1.7, 1.6, 1.5, 1.4] }, "only plausible numbers, last five");
  assert.equal(Object.keys(sanitizeSamples({ samples: Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`k${i}`, [1.5]])) })).length, 64);
});

test("with calibration on, a remembered 2.5 ratio lowers the compaction target from the first run; the ceiling is tunable", () => {
  const provider = "fixture-provider", model = "fixture-model";
  const original = { flag: process.env.VIPER_COMPACTION_CALIBRATION, ceiling: process.env.VIPER_CALIBRATED_INPUT_CEILING };
  try {
    delete process.env.VIPER_COMPACTION_CALIBRATION; delete process.env.VIPER_CALIBRATED_INPUT_CEILING;
    assert.equal(resolveModelContextBudget(provider, model).compactAtTokens, 102_000, "uncalibrated default (COMPACTION_TARGET 120k * 0.85)");
    for (let i = 0; i < 3; i++) contextCalibration.observe(provider, model, 50_000, 125_000);
    assert.equal(resolveModelContextBudget(provider, model).compactAtTokens, 73_680, "140k * 0.38 + 20 480 output reserve");

    process.env.VIPER_CALIBRATED_INPUT_CEILING = "100000";
    assert.equal(resolveModelContextBudget(provider, model).compactAtTokens, 73_680, "ignored while the flag is off");
    process.env.VIPER_COMPACTION_CALIBRATION = "on";
    assert.equal(resolveModelContextBudget(provider, model).compactAtTokens, 58_480);
    process.env.VIPER_CALIBRATED_INPUT_CEILING = "5";
    assert.equal(resolveModelContextBudget(provider, model).compactAtTokens, 73_680, "out-of-range value falls back to 140k");
    process.env.VIPER_CALIBRATED_INPUT_CEILING = "999999999";
    assert.equal(resolveModelContextBudget(provider, model).compactAtTokens, 73_680);
  } finally {
    for (const [name, value] of [["VIPER_COMPACTION_CALIBRATION", original.flag], ["VIPER_CALIBRATED_INPUT_CEILING", original.ceiling]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});
