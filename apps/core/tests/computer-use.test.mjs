import assert from "node:assert/strict";
import { test } from "node:test";
import { executeComputerUse } from "../src/tools/os/registry/computer-use.ts";
import { buildWinTypeScript, escapeWindowsSendKeys, resolveWindowsSendKeys } from "../src/tools/os/windows-desktop.ts";

test("buildWinTypeScript uses clipboard paste for long or multiline text and SendKeys for short single-line text", () => {
  const short = buildWinTypeScript("hello (world)");
  assert.equal(short.mode, "sendkeys");
  assert.ok(short.script.includes("SendWait($txt)"));

  const multiline = buildWinTypeScript("baris 1\nbaris 2");
  assert.equal(multiline.mode, "clipboard");
  assert.ok(multiline.script.includes("Clipboard]::SetText($txt)"));
  assert.ok(multiline.script.includes("SendWait('^v')"));

  const longText = "a".repeat(120);
  const longRes = buildWinTypeScript(longText);
  assert.equal(longRes.mode, "clipboard");
});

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

test("Windows capture reports the virtual-screen origin so image coordinates can be translated (multi-monitor)", async () => {
  const { buildWinCaptureScript } = await import("../src/tools/os/windows-desktop-scripts.ts");
  const script = buildWinCaptureScript("eA==", false);
  assert.match(script, /origin = @\(\$vs\.Left, \$vs\.Top\)/);
  assert.match(script, /CopyFromScreen\(\$vs\.Left, \$vs\.Top, 0, 0/);
});

test("computer_use schema emits OpenAPI/JSON-Schema object items (not Draft-07 tuple array) for coordinate", async () => {
  const { createOsMcpServerInstance } = await import("../src/server/os-mcp-server.ts");
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
  const mcpServer = createOsMcpServerInstance();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await mcpServer.connect(serverTransport);
  const client = new Client({ name: "test", version: "1.0" });
  await client.connect(clientTransport);
  try {
    const { tools } = await client.listTools();
    const def = tools.find(t => t.name === "computer_use");
    assert.ok(def);
    const coord = def.inputSchema?.properties?.coordinate;
    assert.equal(coord?.type, "array");
    assert.equal(Array.isArray(coord?.items), false);
    assert.equal(coord?.items?.type, "number");
    assert.equal(coord?.minItems, 2);
    assert.equal(coord?.maxItems, 2);
  } finally {
    await client.close();
    await mcpServer.close();
  }
});
