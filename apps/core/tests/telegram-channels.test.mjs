import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { TelegramGateway } from "../src/channels/telegram/gateway.ts";
import { GatewayStateStore } from "../src/channels/telegram/state.ts";
import { TelegramConnections } from "../src/channels/telegram/connections.ts";
import { BotSupervisor } from "../src/channels/telegram/supervisor.ts";
import { registerTelegramTools } from "../src/channels/telegram/mcp.ts";
import { SecretBox } from "../src/auth/crypto.ts";
import { patchSkill } from "../src/skills/toolmaker.ts";
import { SkillLoader } from "../src/skills/loader.ts";

function fakeApi() {
  const sent = [];
  return {
    sent,
    updates: async () => [],
    send: async (chatId, text, buttons) => { sent.push({ chatId, text, buttons }); return { message_id: sent.length }; },
    edit: async () => {},
    answer: async () => {},
  };
}

function fakeClient() {
  return {
    createConversation: async () => ({ conversationId: "conv-1" }),
    startRun: async () => ({ runId: "run-1" }),
    run: async () => ({ runId: "run-1", status: "completed" }),
    cancel: async () => ({}),
    decideApproval: async () => ({}),
  };
}

test("Telegram security model: rejects unauthorized Telegram User IDs with numeric ID notice", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "viper-tg-access-"));
  const api = fakeApi();
  const client = fakeClient();
  const allowedUsers = new Set([123456]);
  const allowedChats = new Set();
  let paired = false;

  const gw = await new TelegramGateway({
    api,
    client,
    store: new GatewayStateStore(path.join(dir, "tg.json")),
    allowedChats,
    allowedUsers,
    pairUser: async (chatId, userId) => {
      allowedChats.add(chatId);
      paired = true;
      return true;
    },
    maxAutoContinue: 2,
  }).init();

  // Stranger 999888 sends /start
  await gw.handle({
    update_id: 1,
    message: { message_id: 1, chat: { id: 999888, type: "private" }, from: { id: 999888 }, text: "/start" },
  });
  assert.equal(api.sent.length, 1);
  assert.match(api.sent[0].text, /⛔ Akses ditolak/);
  assert.match(api.sent[0].text, /999888/);
  assert.equal(paired, false);

  // Authorized user 123456 sends /start
  await gw.handle({
    update_id: 2,
    message: { message_id: 2, chat: { id: 123456, type: "private" }, from: { id: 123456, first_name: "Andra" }, text: "/start" },
  });
  assert.equal(api.sent.length, 2);
  assert.match(api.sent[1].text, /Terhubung dengan Viper/);
  assert.match(api.sent[1].text, /123456/);
  assert.equal(paired, true);
  assert.ok(allowedChats.has(123456));
});

test("Telegram in-chat MCP tools: setup, status, allow_user, pause, and disconnect", async () => {
  const map = new Map();
  const issued = [];
  const store = {
    setting: async (k) => map.get(k) || null,
    saveSetting: async (k, v) => { map.set(k, v); },
    issue: async (acc, kind, label) => { const token = `vpt_${acc}`; issued.push({ acc, token }); return { token, expiresAt: null }; },
    revokeApiToken: async () => 1,
    byActorId: async (actorId) => ({ id: "acc-1", actorId, email: "owner@viper.dev" }),
    owner: async () => ({ id: "acc-1", actorId: "actor-owner", email: "owner@viper.dev" }),
  };

  const connections = new TelegramConnections(store, new SecretBox("k".repeat(64)));
  const supervisor = new BotSupervisor({
    connections,
    apiFor: () => fakeApi(),
    clientFor: () => fakeClient(),
    maxAutoContinue: 2,
    sleep: async () => {},
    pollTimeoutSec: 0,
  });

  const fakeAdmin = {
    me: async () => ({ id: 555666, username: "vipernew_bot" }),
    deleteWebhook: async () => {},
  };

  const server = new McpServer({ name: "test-telegram-tools", version: "1.0.0" });
  registerTelegramTools(server, {
    connections,
    supervisor,
    store,
    adminFor: () => fakeAdmin,
  }, { actorId: "actor-owner" });

  const tools = server._registeredTools;
  assert.ok(tools["telegram_channel_status"]);
  assert.ok(tools["telegram_channel_setup"]);
  assert.ok(tools["telegram_channel_allow_user"]);
  assert.ok(tools["telegram_channel_remove_user"]);
  assert.ok(tools["telegram_channel_pause"]);
  assert.ok(tools["telegram_channel_disconnect"]);

  // 1. Initial status: disconnected
  const initStatus = await tools["telegram_channel_status"].handler({}, {});
  assert.equal(initStatus.structuredContent.connected, false);

  // 2. Setup bot with allowed user IDs
  const setupRes = await tools["telegram_channel_setup"].handler({
    botToken: "555666:" + "x".repeat(35),
    allowedUserIds: [111222, 333444],
  }, {});
  assert.equal(setupRes.structuredContent.connected, true);
  assert.equal(setupRes.structuredContent.bot.username, "vipernew_bot");
  assert.deepEqual(setupRes.structuredContent.allowedUsers, [111222, 333444]);

  // 3. Status now reflects live connection
  const activeStatus = await tools["telegram_channel_status"].handler({}, {});
  assert.equal(activeStatus.structuredContent.connected, true);
  assert.equal(activeStatus.structuredContent.bot.username, "vipernew_bot");
  assert.deepEqual(activeStatus.structuredContent.allowedUsers, [111222, 333444]);

  // 4. Add allowed user
  const allowRes = await tools["telegram_channel_allow_user"].handler({ userIds: [999000] }, {});
  assert.deepEqual(allowRes.structuredContent.allowedUsers, [111222, 333444, 999000]);

  // 5. Remove allowed user
  const removeRes = await tools["telegram_channel_remove_user"].handler({ userId: 111222 }, {});
  assert.deepEqual(removeRes.structuredContent.allowedUsers, [333444, 999000]);

  // 6. Pause & resume
  const pauseRes = await tools["telegram_channel_pause"].handler({ paused: true }, {});
  assert.equal(pauseRes.structuredContent.paused, true);

  // 7. Disconnect
  const disconnRes = await tools["telegram_channel_disconnect"].handler({}, {});
  assert.equal(disconnRes.structuredContent.disconnected, true);
  const endStatus = await tools["telegram_channel_status"].handler({}, {});
  assert.equal(endStatus.structuredContent.connected, false);
});

test("Skill self-improvement: skill_patch writes reference file and outputs review notice", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "viper-skill-patch-"));
  const skillDir = path.join(dir, "kaggle-competitions");
  await fs.mkdir(skillDir, { recursive: true });
  await fs.writeFile(path.join(skillDir, "SKILL.md"), `---
name: kaggle-competitions
description: Kaggle competition workflows
---

# kaggle-competitions SOP

## Rules
- Always validate on holdout fold
`, "utf8");

  const loader = new SkillLoader(dir);
  await loader.loadAll();

  const res = await patchSkill(dir, {
    skill: "kaggle-competitions",
    pitfall: "Leakage happens when scaling before CV split",
    file: {
      path: "references/tabular-classification.md",
      content: "# Tabular Classification Guide\nUse LightGBM with early stopping.",
    },
    explanation: "Learned tabular classification best practice",
  }, loader);

  assert.equal(res.ok, true);
  assert.equal(res.review, "💾 Self-improvement review: Skill 'kaggle-competitions' patched · Skill 'kaggle-competitions' written (references/tabular-classification.md)");

  // Verify reference file was created on disk
  const refContent = await fs.readFile(path.join(skillDir, "references", "tabular-classification.md"), "utf8");
  assert.match(refContent, /Tabular Classification Guide/);

  // Verify SKILL.md has Pitfalls
  const updatedMd = await fs.readFile(path.join(skillDir, "SKILL.md"), "utf8");
  assert.match(updatedMd, /## Pitfalls/);
  assert.match(updatedMd, /Leakage happens/);
});
