import assert from "node:assert/strict";
import test from "node:test";
import { parseAppConfig } from "../src/config/env.ts";
import { exposureWarning } from "../src/runtime/exposure.ts";

test("core listens only on this machine unless told otherwise, and warns when exposed", () => {
  for (const host of ["127.0.0.1", "::1", "localhost", " LOCALHOST "]) assert.equal(exposureWarning(host), undefined, host);
  for (const host of ["0.0.0.0", "::", "192.168.1.5"]) assert.match(exposureWarning(host) ?? "", /viper_pro_core_exposed/, host);
});

test("the default listen address is loopback; an explicit address is honoured", () => {
  const base = { VIPER_CURSOR_SECRET: "ab".repeat(32) };
  assert.equal(parseAppConfig(base).listen.host, "127.0.0.1");
  assert.equal(parseAppConfig({ ...base, VIPER_PRO_LISTEN_HOST: "0.0.0.0" }).listen.host, "0.0.0.0");
});
