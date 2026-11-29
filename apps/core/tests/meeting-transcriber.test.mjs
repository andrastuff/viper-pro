import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const scripts = path.resolve("skills/meeting-transcriber-local/scripts");
const py = code => spawnSync("python3", ["-I", "-c", `import sys; sys.path.insert(0, ${JSON.stringify(scripts)})\n${code}`], { encoding: "utf8" });

test("workspace_path refuses escapes and accepts inner paths", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "viper-mt-"));
  try {
    assert.equal(py(`from formatting import workspace_path as w\nprint(w(${JSON.stringify(root)}, "input/a.m4a"))`).status, 0);
    for (const bad of ["../x.m4a", "/etc/passwd", "input/../../x"]) {
      const r = py(`from formatting import workspace_path as w\nw(${JSON.stringify(root)}, ${JSON.stringify(bad)})`);
      assert.notEqual(r.status, 0, bad);
      assert.match(r.stderr, /inside the workspace/);
    }
    fs.symlinkSync("/etc", path.join(root, "link"));
    assert.notEqual(py(`from formatting import workspace_path as w\nw(${JSON.stringify(root)}, "link/passwd")`).status, 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("markdown transcript has timestamps and skips empty segments", () => {
  const out = execFileSync("python3", ["-I", "-c", `import sys; sys.path.insert(0, ${JSON.stringify(scripts)})
from formatting import to_markdown, timestamp
print(timestamp(3725)); print(to_markdown("r.m4a", [{"start": 0, "text": " Halo "}, {"start": 61, "text": "  "}, {"start": 3725, "text": "Selesai"}], "id", 3730))`], { encoding: "utf8" });
  assert.match(out, /^01:02:05/);
  assert.match(out, /\*\*\[00:00:00\]\*\* Halo/);
  assert.match(out, /\*\*\[01:02:05\]\*\* Selesai/);
  assert.doesNotMatch(out, /00:01:01/);
  assert.match(out, /Segmen: 3/);
});

test("transcribe rejects missing and unsupported files with a JSON error", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "viper-mt-"));
  try {
    fs.writeFileSync(path.join(root, "notes.txt"), "x");
    for (const [file, message] of [["nope.m4a", /not found/], ["notes.txt", /Unsupported/], ["../escape.m4a", /inside the workspace/]]) {
      const r = spawnSync("python3", ["-I", path.join(scripts, "transcribe.py")], { encoding: "utf8",
        env: { ...process.env, VIPER_PRO_WORKSPACE_ROOT: root, VIPER_SKILL_PARAMS: JSON.stringify({ audioFile: file }) } });
      assert.equal(r.status, 1);
      assert.match(JSON.parse(r.stdout).error, message);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
