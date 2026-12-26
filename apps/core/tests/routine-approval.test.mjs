import test from "node:test";
import assert from "node:assert/strict";
import { routineApproval } from "../src/runtime/routine-approval.ts";
import { parseApprovalMode } from "../src/auth/approval-mode.ts";

const approval = (name, args, tool = {}) => ({ arguments: args, proposal: { tool: { name, serverId: "server-os", connectionId: "conn-os-u1", ...tool } } });
const ok = (name, args, tool) => routineApproval(approval(name, args, tool), "linux");
const shell = command => ok("os_shell_exec", { command });

test("reading, git reads and small preparations run without a tap", () => {
  for (const command of ["ls -la", "cat a.txt | grep -n x | head -5", "cd /srv/app && git status --short", "git -C /srv/app log --oneline -5",
    "git diff --stat", "git add -A", "git branch -a", "mkdir -p output/x", "sleep 5 && ss -ltn", "systemctl status nginx"]) assert.equal(shell(command), true, command);
  for (const name of ["os_git_status", "os_git_diff", "os_git_checkpoint", "work_claims"]) assert.equal(ok(name, {}), true, name);
  assert.equal(ok("os_file_edit", { path: "projects/a/app.py" }), true);
  assert.equal(ok("os_file_write", { path: "output/report.md" }), true);
});

test("delete, send, push, restart, scripts and anything unknown still ask", () => {
  for (const command of ["rm -rf build", "ls; rm a", "ls && git push", "git push origin main", "git commit -m x", "git reset --hard", "git clean -fdx",
    "git branch -D main", "git checkout .", "git -c core.pager=sh log", "git log --output=/etc/passwd", "git diff --ext-diff", "systemctl restart nginx",
    "docker rm x", "curl https://example.com", "ssh root@host uptime", "python3 a.py", "node a.js", "npm test", "bash x.sh", "echo hi > a.txt",
    "cat <<'E'\nrm a\nE", "ls $(rm a)", "find . -delete", "find . -exec rm {} \\;", "xargs rm", "env rm a", "sudo ls", "mv a b", "cp a b", "kill 1",
    "mkdir -m 777 x", "sleep 1; reboot", "git *", ""]) assert.equal(shell(command), false, command);
  for (const name of ["python_execute", "job_start", "job_cancel", "self_restart", "email_send", "skill_patch", "schedule_create",
    "project_memory_save", "os_project_check", "sandbox_exec", "workspace_tool", "something_new"]) assert.equal(ok(name, {}), false, name);
});

test("overwrites, sensitive or escaping paths and foreign tools ask", () => {
  assert.equal(ok("os_file_write", { path: "output/report.md", overwrite: true }), false);
  for (const path of [".env", "app/.env.production", ".git/config", ".viper/db/engine.db", "skills/x/main.py", "a/hooks/pre-commit", ".husky/pre-commit",
    "deploy.sh", "unit/viper.service", "cron.d/job", "package.json", "../outside.txt", ""]) {
    assert.equal(ok("os_file_edit", { path }), false, path);
    assert.equal(ok("os_file_write", { path }), false, path);
  }
  assert.equal(ok("os_file_edit", {}), false);
  assert.equal(ok("os_git_status", {}, { serverId: "hub-x", connectionId: "hub-x-1" }), false);
  assert.equal(routineApproval(approval("os_shell_exec", { command: "ls" }), "win32"), false);
});

test("unknown stored modes fall back to asking", () => {
  assert.deepEqual(["ask_risky", "always_allow", "yolo", null].map(parseApprovalMode), ["ask_risky", "always_allow", "ask", "ask"]);
});
