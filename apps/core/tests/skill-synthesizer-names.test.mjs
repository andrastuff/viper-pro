import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { draftSkillMarkdown, legacySlug, synthesizeSkillDrafts, workflowIdentity } from "../src/learning/synthesizer.ts";

test("known tool sequences get readable names and titles", () => {
  assert.deepEqual(workflowIdentity(["os_file_read", "os_file_edit", "os_project_check"]), { slug: "auto-edit-code-and-verify", title: "Ubah kode lalu periksa hasilnya" });
  assert.equal(workflowIdentity(["os_file_read", "os_file_edit", "os_shell_exec"]).slug, "auto-edit-code-and-run");
  assert.equal(workflowIdentity(["os_grep", "os_file_read", "os_file_edit"]).slug, "auto-find-and-edit-code");
  assert.equal(workflowIdentity(["web_search", "browser_fetch"]).title, "Riset web");
});

test("unknown sequences are described from their actions, repeats collapse, and the slug stays short", () => {
  const id = workflowIdentity(["os_grep", "os_grep", "os_file_read", "os_shell_exec"]);
  assert.equal(id.slug, "auto-find-read-run");
  assert.equal(id.title, "Cari, lalu baca, lalu jalankan");
  assert.ok(workflowIdentity(["os_directory_list", "os_code_navigate", "os_repo_map", "os_code_outline"]).slug.length <= 48);
});

test("a sequence with a tool we cannot name keeps the old tool-name slug (no collisions with other tools)", () => {
  assert.equal(workflowIdentity(["shell", "read_file", "write_file"]).slug, "auto-shell-read-file-write-file");
  assert.equal(workflowIdentity(["os_file_read", "my_custom_tool"]).slug, legacySlug(["os_file_read", "my_custom_tool"]));
});

test("the draft shows the readable title and description, not the raw slug", () => {
  const md = draftSkillMarkdown({ slug: "auto-edit-code-and-verify", steps: ["os_file_read", "os_file_edit", "os_project_check"], runs: 45, pitfalls: [] });
  assert.match(md, /^name: auto-edit-code-and-verify$/m);
  assert.match(md, /^description: "Ubah kode lalu periksa hasilnya \(alur otomatis dari 45 run berhasil: os_file_read -> os_file_edit -> os_project_check\)\."$/m);
  assert.match(md, /^# Ubah kode lalu periksa hasilnya$/m);
  assert.match(md, /^status: draft$/m);
});

test("an old raw-name draft (and its history) is renamed to the readable name; an edited skill is left alone", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "viper-synth-names-"));
  try {
    const steps = ["os_file_read", "os_file_edit", "os_project_check"], old = legacySlug(steps);
    assert.equal(old, "auto-os-file-read-os-file-edit-os-project-check");
    await fs.mkdir(path.join(dir, old), { recursive: true });
    await fs.writeFile(path.join(dir, old, "SKILL.md"), `---\nname: ${old}\ndescription: old\nstatus: draft\n---\n# old\n`);
    await fs.mkdir(path.join(dir, ".history", old), { recursive: true });
    const rows = ["r1", "r2", "r3"].flatMap((runId, i) => steps.map((tool, k) => ({ runId, tool, status: "succeeded", at: i * 10 + k, external: false })));
    const out = await synthesizeSkillDrafts(rows, dir);
    assert.equal(out[0].slug, "auto-edit-code-and-verify");
    await assert.rejects(fs.access(path.join(dir, old)), "old folder is gone");
    assert.match(await fs.readFile(path.join(dir, "auto-edit-code-and-verify", "SKILL.md"), "utf8"), /^name: auto-edit-code-and-verify$/m);
    await fs.access(path.join(dir, ".history", "auto-edit-code-and-verify")); // history moved with it

    // a skill the user took over (no longer a draft) keeps its name
    const dir2 = await fs.mkdtemp(path.join(os.tmpdir(), "viper-synth-names-"));
    await fs.mkdir(path.join(dir2, old), { recursive: true });
    await fs.writeFile(path.join(dir2, old, "SKILL.md"), `---\nname: ${old}\ndescription: mine\n---\n# mine\n`);
    await synthesizeSkillDrafts(rows, dir2);
    await fs.access(path.join(dir2, old, "SKILL.md"));
    await fs.rm(dir2, { recursive: true, force: true });
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
