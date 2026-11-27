import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { extractOAuthClient } from "../src/models/antigravity/oauth-client.ts";

test("local OAuth client detection accepts only the expected public application pair", () => {
  const clientId = '123456-abcdefghijklmnopqrstuvwxyz.apps.googleusercontent.com';
  const clientSecret = `GOCSPX-${'a'.repeat(28)}`;
  const digest = value => createHash('sha256').update(value).digest('hex');
  const binary = Buffer.from(`\0${clientId}\0${clientSecret}\0`);
  assert.deepEqual(extractOAuthClient(binary, { clientId: digest(clientId), clientSecret: digest(clientSecret) }), { clientId, clientSecret });
  assert.throws(() => extractOAuthClient(binary, { clientId: digest(clientId), clientSecret: digest('different') }), /unsupported/);
});
