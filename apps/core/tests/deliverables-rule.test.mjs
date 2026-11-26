import assert from "node:assert/strict";
import test from "node:test";
import { CORE_PROMPT, DELIVERABLES_RULE, PUBLISH_REMINDER, createProInstructionsV2, needsPublishReminder, selectTopics } from "../src/runtime/instructions-v2.ts";
import { createProInstructions } from "../src/runtime/instructions.ts";

// Regression: a finished video was saved to output/ but never published, so the user had no download in the UI.
// Cause: the rule lived only in a keyword topic and said the UI shows files "automatically".

test("the core prompt always tells the agent to publish deliverables", () => {
  assert.ok(CORE_PROMPT.includes(DELIVERABLES_RULE), "rule is part of the static core prompt");
  assert.match(DELIVERABLES_RULE, /artifact_publish/);
  assert.match(DELIVERABLES_RULE, /bukan lampiran otomatis/, "must say output/ files are not attachments by themselves");
  assert.ok(DELIVERABLES_RULE.length < 260, "stays short: it is paid on every run");
});

test("the reminder appears only when the run produced output with file-writing tools and did not publish", () => {
  assert.equal(needsPublishReminder([]), false, "greeting / no tools");
  assert.equal(needsPublishReminder(["os_file_read", "os_grep"]), false, "read-only work");
  for (const tool of ["python_execute", "job_status", "os_shell_exec", "sandbox_exec"]) {
    assert.equal(needsPublishReminder([tool]), true, tool);
    assert.equal(needsPublishReminder([tool, "artifact_publish"]), false, `${tool} then published`);
  }
  assert.ok(createProInstructionsV2({ usedTools: ["job_status"] }).dynamic.includes(PUBLISH_REMINDER));
  assert.ok(!createProInstructionsV2({ usedTools: ["job_status", "artifact_publish"] }).dynamic.includes(PUBLISH_REMINDER));
  assert.ok(!createProInstructionsV2({ userText: ["halo"] }).dynamic.includes(PUBLISH_REMINDER), "never in the static core");
});

test("a bare follow-up message still carries the publish rule (no topic words needed)", () => {
  for (const text of ["lanjut", "gas kerjakan", "ok", "terus"]) {
    const prompt = createProInstructionsV2({ userText: [text] });
    assert.ok(prompt.system.includes("artifact_publish"), `core system prompt for "${text}"`);
  }
});

test("the media topic is selected for rendering words that older keywords missed", () => {
  for (const text of ["perbaiki grafis videonya", "render ulang shot 3", "kirim file .mp4 nya", "mana lampirannya"]) {
    assert.ok(selectTopics({ userText: [text] }).some(topic => topic.id === "media"), text);
  }
});

test("prompt texts never claim that the UI shows output/ files automatically", () => {
  const v2 = createProInstructionsV2({ userText: ["buat video"] });
  const all = [v2.system, v2.dynamic, createProInstructions()].join("\n");
  assert.doesNotMatch(all, /UI otomatis menampilkan file itu/, "old ambiguous v1 wording");
  assert.match(all, /artifact_publish/);
  assert.match(all, /downloads\[\]/);
});
