import test from "node:test";
import assert from "node:assert/strict";
import { extractRefreshToken } from "../src/models/antigravity/credentials.ts";

test("extracts one nested token without including it in errors", () => {
  const token = `1//${"a".repeat(48)}`;
  const inner = Buffer.from(`\u0001${token}\u0002`).toString("base64");
  const outer = Buffer.from(`\u0001${inner}\u0002`).toString("base64");
  assert.equal(extractRefreshToken(outer), token);
  for (const bad of ["", "!", Buffer.from("none").toString("base64")]) {
    assert.throws(() => extractRefreshToken(bad), error => !error.message.includes(token));
  }
});

test("rejects ambiguous credentials and oversized input", () => {
  const tokenA = `1//${"a".repeat(48)}`, tokenB = `1//${"b".repeat(48)}`;
  assert.throws(() => extractRefreshToken(Buffer.from(`${tokenA}\0${tokenB}`).toString("base64")), /ambiguous/);
  assert.throws(() => extractRefreshToken(Buffer.from(`1//${"a".repeat(600)}`).toString("base64")), /unavailable/);
  assert.throws(() => extractRefreshToken("x".repeat(300000)), /format/);
});
