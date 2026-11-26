import assert from "node:assert/strict";
import os from "node:os";
import test from "node:test";
import { executeComputerUse } from "../src/tools/os/registry/computer-use.ts";

test("computer_use never fakes success on unsupported actions or non-macOS GUI actions", async () => {
  const scroll = await executeComputerUse({ action: "scroll" });
  assert.equal(scroll.ok, false);
  assert.equal(scroll.error, "UNSUPPORTED_ACTION");

  const windows = await executeComputerUse({ action: "list_windows" });
  assert.equal(windows.ok, false);
  assert.equal(windows.error, "UNSUPPORTED_ACTION");

  if (os.platform() !== "darwin") {
    for (const args of [
      { action: "list_apps" },
      { action: "focus_app", app: "Notepad" },
      { action: "type", text: "hello" },
      { action: "key", keys: "enter" },
      { action: "click", coordinate: [10, 20] },
      { action: "capture" },
    ]) {
      const res = await executeComputerUse(args);
      assert.equal(res.ok, false, `${args.action} must report ok: false on ${os.platform()}`);
      assert.equal(res.error, "UNSUPPORTED_PLATFORM");
    }
  }
});

test("computer_use validates http/https URLs and finite coordinates", async () => {
  const badProto = await executeComputerUse({ action: "open_url", url: "file:///etc/passwd" });
  assert.equal(badProto.ok, false);
  assert.match(String(badProto.error), /http/i);

  const badUrl = await executeComputerUse({ action: "open_url", url: "not a url" });
  assert.equal(badUrl.ok, false);

  const nanCoord = await executeComputerUse({ action: "click", coordinate: [Number.NaN, 10] });
  assert.equal(nanCoord.ok, false);
});
