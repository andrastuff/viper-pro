import assert from "node:assert/strict";
import test from "node:test";
import { decideProTool } from "../src/runtime/tool-policy.ts";

const open = { safeMode: false, requireDocker: false, workspacePython: { installPolicy: "manual" } };
const readOnly = new Set(["telegram_channel_status"]);

test("Telegram admin tools need approval even when safe mode is off; status stays free", () => {
  for (const tool of ["telegram_channel_setup", "telegram_channel_allow_user", "telegram_channel_remove_user", "telegram_channel_pause", "telegram_channel_disconnect"]) {
    assert.equal(decideProTool(open, readOnly, tool), "requires_approval", tool);
    assert.equal(decideProTool({ ...open, safeMode: true }, readOnly, tool), "requires_approval", tool);
  }
  assert.equal(decideProTool(open, readOnly, "telegram_channel_status"), "execute");
});
