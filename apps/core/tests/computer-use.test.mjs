import assert from "node:assert/strict";
import { test } from "node:test";
import { executeComputerUse } from "../src/tools/os/registry/computer-use.ts";
import { escapeWindowsSendKeys, resolveWindowsSendKeys } from "../src/tools/os/windows-desktop.ts";

test("Windows SendKeys escaping and shortcut translation handle special characters safely", () => {
  assert.equal(escapeWindowsSendKeys("a+b^(c)%~{[}]"), "a{+}b{^}{(}c{)}{%}{~}{{}{[}{}}{]}");
  assert.equal(escapeWindowsSendKeys("baris1\nbaris2"), "baris1{ENTER}baris2");
  assert.equal(resolveWindowsSendKeys("ctrl+c"), "^(c)");
  assert.equal(resolveWindowsSendKeys("alt+tab"), "%({TAB})");
  assert.equal(resolveWindowsSendKeys("ctrl+shift+f5"), "^+({F5})");
  assert.equal(resolveWindowsSendKeys("enter"), "{ENTER}");
});

test("computer_use rejects invalid URLs, empty text/keys/app, and non-finite coordinates", async () => {
  const badUrl = await executeComputerUse({ action: "open_url", url: "file:///C:/Windows/win.ini" });
  assert.equal(badUrl.ok, false);

  const missingCoord = await executeComputerUse({ action: "click" });
  assert.equal(missingCoord.ok, false);

  const nanCoord = await executeComputerUse({ action: "right_click", coordinate: [Number.NaN, 10] });
  assert.equal(nanCoord.ok, false);

  const noText = await executeComputerUse({ action: "type", text: "" });
  assert.equal(noText.ok, false);

  const noKeys = await executeComputerUse({ action: "key", keys: "" });
  assert.equal(noKeys.ok, false);

  const noApp = await executeComputerUse({ action: "focus_app", app: "" });
  assert.equal(noApp.ok, false);

  const waited = await executeComputerUse({ action: "wait", durationMs: 15 });
  assert.deepEqual(waited, { ok: true, waitedMs: 15 });
});
