import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createEngineHttpServer, migrateDatabase, openSqliteDatabase, parseId } from "viper-engine";
import { createProHttpOptions } from "../src/runtime/engine-options.js";

test("createProHttpOptions + viper-engine accept >1 MB inline screenshot + text without PAYLOAD_TOO_LARGE", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "viper-payload-"));
  const db = await openSqliteDatabase({
    engine: path.join(dir, "engine.db"),
    pro: path.join(dir, "pro.db"),
  });
  try {
    await migrateDatabase(db);
    const identity = { appId: parseId("app", "viper-pro"), actorId: parseId("actor", "owner") };
    const app = createEngineHttpServer(db, {
      ...createProHttpOptions(async token => (token === "ok-tok" ? identity : undefined), Buffer.alloc(32, 7)),
      schemaCheck: false,
    });
    try {
      const conv = await app.inject({
        method: "POST",
        url: "/api/v1/conversations",
        headers: { authorization: "Bearer ok-tok" },
        payload: { title: "Screenshot payload test" },
      });
      assert.equal(conv.statusCode, 201, conv.body);
      const { conversationId } = conv.json();

      // 1.2 MB base64 inline image + text (previously rejected at 256 KB by Fastify & schema-validation)
      const largeBase64 = "QUJD".repeat(300_000);
      const run = await app.inject({
        method: "POST",
        url: `/api/v1/conversations/${conversationId}/runs`,
        headers: { authorization: "Bearer ok-tok", "idempotency-key": "big-shot-1" },
        payload: {
          input: {
            content: [
              { type: "text", text: "Tolong cek screenshot besar ini" },
              { type: "image", source: { kind: "inline", mediaType: "image/png", encoding: "base64", data: largeBase64 } },
            ],
          },
        },
      });
      assert.equal(run.statusCode, 202, run.body);
      assert.ok(run.json().runId);
    } finally {
      await app.close();
    }
  } finally {
    await db.end();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
