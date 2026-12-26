import test from "node:test";
import assert from "node:assert/strict";
import { TelegramApprovals } from "../src/channels/telegram/approvals.ts";

const approval = (id, command) => ({ approvalId: id, revision: 1, status: "pending", expiresAt: Date.now() + 60_000, arguments: { command },
  proposal: { runId: "run-1", tool: { name: "os_shell_exec", serverId: "server-os", connectionId: "conn-os-u1" } } });

test("ask_risky accepts only the routine call; switching to always allow picks up the rest", async () => {
  const decided = [], attempted = new Set(), signal = new AbortController().signal;
  let mode = "ask_risky";
  const approvals = new TelegramApprovals({}, { decideApproval: async id => { decided.push(id); } }, async () => {}, {}, async () => mode);
  const pending = [approval("safe", "ls"), approval("risky", "rm -rf x"), approval("safe2", "git status")];
  const auto = () => approvals.auto(7, {}, "run-1", pending, attempted, signal);
  assert.equal(await auto(), true);
  assert.deepEqual(decided, ["safe", "safe2"]);
  mode = "always_allow";
  await auto();
  assert.deepEqual(decided, ["safe", "safe2", "risky"]);
});

test("three modes: labels, commands and buttons", async () => {
  const { modeButtons, modeLabel, MODE_COMMANDS } = await import("../src/channels/telegram/controls.ts");
  assert.deepEqual(["ask", "ask_risky", "always_allow"].map(modeLabel), ["Ketat", "Standar", "Akses penuh"]);
  assert.deepEqual(["/ketat", "/standar", "/penuh"].map(name => MODE_COMMANDS[name]), ["ask", "ask_risky", "always_allow"]);
  assert.equal(modeButtons("ask_risky", true).length, 2);
});
