import test from "node:test";
import assert from "node:assert/strict";
import { entryMatches, viperUnit } from "./lib/systemd-unit.mjs";

const proc = (files) => ({ platform: "linux", readFile: (p) => { if (!(p in files)) throw new Error("ENOENT"); return files[p]; }, readLink: () => files.cwd });

test("a systemd viper unit serving this installation's core is recognized", () => {
  const io = proc({ "/proc/7/cgroup": "0::/system.slice/viper-core.service\n", "/proc/7/cmdline": "/opt/node/bin/node\0dist/main.js\0", cwd: "/srv/viper/apps/core" });
  assert.equal(viperUnit("/srv/viper", "core", 7, io), "viper-core.service");
});

test("foreign units, other installations and non-node processes are not", () => {
  const base = { "/proc/7/cmdline": "/opt/node/bin/node\0dist/main.js\0", cwd: "/srv/viper/apps/core" };
  assert.equal(viperUnit("/srv/viper", "core", 7, proc({ ...base, "/proc/7/cgroup": "0::/system.slice/nestjs-api.service\n" })), undefined);
  assert.equal(viperUnit("/srv/viper", "core", 7, proc({ ...base, cwd: "/srv/other/apps/core", "/proc/7/cgroup": "0::/system.slice/viper-core.service\n" })), undefined);
  assert.equal(viperUnit("/srv/viper", "core", 7, proc({ ...base, "/proc/7/cgroup": "0::/user.slice/user-0.slice/session-3.scope\n" })), undefined);
  assert.equal(viperUnit("/srv/viper", "core", 7, { ...proc({}), platform: "darwin" }), undefined);
  assert.equal(entryMatches("/r", "core", "/r/apps/core", ["/usr/bin/python3", "dist/main.js"]), false);
  assert.equal(entryMatches("/r", "core", "/", ["node", "/r/apps/core/dist/main.js"]), true);
  assert.equal(entryMatches("/r", "ui", "/r/apps/core", ["node", "dist/main.js"]), false);
});
