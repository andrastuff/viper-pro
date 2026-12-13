import test from "node:test";
import assert from "node:assert/strict";
import { toolFailure } from "../src/server/tool-errors.ts";

const enoent = (path) => Object.assign(new Error(`ENOENT: no such file or directory, scandir '${path}'`), { code: "ENOENT", syscall: "scandir", path });

test("a missing relative path says it was resolved from the workspace root", () => {
  const out = toolFailure(enoent("/etc/viper/data/apps/core/src/channels/telegram"), "/etc/viper/data");
  assert.match(out.content[0].text, /^PATH_NOT_FOUND: /);
  assert.match(out.content[0].text, /Detail: ENOENT scandir apps\/core\/src\/channels\/telegram \(resolved from the workspace root, see viper_status; files elsewhere need an absolute path\)/);
  assert.doesNotMatch(out.content[0].text, /monorepo/);
});

test("an absolute path outside the root is shown as is, without the root hint", () => {
  const out = toolFailure(enoent("/etc/viper/src/nope"), "/etc/viper/data");
  assert.match(out.content[0].text, /Detail: ENOENT scandir \/etc\/viper\/src\/nope$/);
});
