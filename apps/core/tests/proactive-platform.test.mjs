import test from "node:test";
import assert from "node:assert/strict";
import { buildProactiveContext } from "../src/runtime/proactive-context.ts";

const items = [
  { kind: "lesson", title: "PowerShell runtime: scope, quoting dan exit code", snippet: "Windows: os_shell_exec …" },
  { kind: "fact", title: "Viper Pro berjalan langsung di server DG", snippet: "systemd viper-core" },
];
const memory = { search: async () => ({ items }), save: async () => undefined };
const history = [{ role: "user", content: [{ type: "text", text: "cek kenapa restart core gagal di server" }] }];

test("memory lessons about another OS are left out of the proactive context", async () => {
  const text = await buildProactiveContext({ memory }, { actorId: "a", appId: "x" }, history);
  if (process.platform === "win32") assert.match(text, /PowerShell runtime/);
  else assert.doesNotMatch(text ?? "", /PowerShell runtime/);
  assert.match(text, /server DG/);
});
