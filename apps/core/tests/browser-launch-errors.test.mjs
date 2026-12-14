import assert from "node:assert/strict";
import test from "node:test";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { BrowserPool, launchFailure } from "../src/browser/pool.js";
import { errorDetail } from "../src/tools/os/tool-error.js";

// Regression: os_image_read reported the generic "No successful result is confirmed" for two very different install
// faults, so the cause (missing browser download vs missing system libraries) was invisible and retries were blind.
test("browser launch faults are reported with an actionable cause, not a generic execution failure", () => {
  const missingBinary = launchFailure(new Error(
    "browserType.launch: Executable doesn't exist at /root/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell"
  ));
  assert.match(missingBinary.message, /browser binary is not installed/i);
  const binaryDetail = errorDetail(missingBinary, "/etc/viper/data");
  assert.ok(binaryDetail, "detail must not be empty, otherwise the model cannot self-correct");
  assert.match(binaryDetail, /playwright-core\/cli\.js install chromium-headless-shell/);
  assert.match(binaryDetail, /chrome-headless-shell-linux64/);

  const missingLibs = launchFailure(new Error(
    "browserType.launch: Target page, context or browser has been closed\n"
    + "/root/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell: "
    + "error while loading shared libraries: libatk-1.0.so.0: cannot open shared object file: No such file or directory\n"
    + "libatspi.so.0: cannot open shared object file: No such file or directory"
  ));
  assert.match(missingLibs.message, /missing system libraries/i);
  const libDetail = errorDetail(missingLibs, "/etc/viper/data");
  assert.ok(libDetail, "detail must not be empty");
  assert.match(libDetail, /libatk-1\.0\.so\.0/);
  assert.match(libDetail, /libatspi\.so\.0/);
  assert.match(libDetail, /apt-get install/);

  // An unrecognised launch error still keeps the original text so the next attempt is informed.
  const other = launchFailure(new Error("browserType.launch: spawn EACCES"));
  assert.match(other.message, /Failed to launch the browser/i);
  assert.match(String(errorDetail(other, "/etc/viper/data")), /EACCES/);
});

// Proves the pool actually wires launchFailure in (the unit assertions alone would not catch a revert of that line).
test("BrowserPool surfaces the actionable cause when the browser cannot start", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "viper-pool-"));
  const fake = path.join(dir, "chrome-headless-shell");
  try {
    await fs.writeFile(fake, "#!/bin/sh\nexit 1\n", { mode: 0o644 }); // not executable -> spawn fails
    const pool = new BrowserPool({ executablePath: fake, idleTimeoutMs: 1_000 });
    let caught;
    try { await pool.withPage(async () => undefined); } catch (error) { caught = error; }
    assert.ok(caught, "a broken browser must fail, not silently succeed");
    assert.match(caught.message, /Failed to launch the browser/i);
    const detail = errorDetail(caught, dir);
    assert.ok(detail && detail.length > 20, "detail must explain the cause: " + String(detail));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
