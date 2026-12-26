import test from "node:test";
import assert from "node:assert/strict";
import { riskyApproval } from "../src/runtime/risky-approval.ts";
import { parseApprovalMode } from "../src/auth/approval-mode.ts";

const approval = (name, args, tool = {}) => ({ arguments: args, proposal: { tool: { name, serverId: "server-os", connectionId: "conn-os-u1", ...tool } } });
const risky = (name, args, tool) => riskyApproval(approval(name, args, tool));
const shell = command => risky("os_shell_exec", { command });

test("ordinary work runs without a tap", () => {
  for (const command of ["ls -la", "npm test", "npx tsc --noEmit", "python3 build.py", "node a.js", "git status", "git commit -m x", "git add -A",
    "curl -s https://example.com", "cp a b", "mkdir -p x", "docker ps", "systemctl status nginx", "cat x.log | grep error", "docker run --rm alpine true"])
    assert.equal(shell(command), false, command);
  assert.equal(risky("os_file_edit", { path: "projects/a/app.py" }), false);
  assert.equal(risky("os_file_write", { path: "output/r.md", overwrite: true }), false);
  assert.equal(risky("python_execute", { code: "print(1)" }), false);
});

test("delete, send, push, restart, kill and remote actions ask", () => {
  for (const command of ["rm -rf build", "ls; rm a", "/bin/rm a", "r\\m a", "\"rm\" a", "find . -delete", "find . -exec rm {} +", "xargs rm < f",
    "git push", "git -C /x push origin main", "git reset --hard", "git clean -fdx", "git branch -D main", "git checkout .", "git restore .",
    "systemctl restart nginx", "service nginx reload", "pm2 delete all", "kill -9 1", "pkill node", "reboot", "docker rm x", "docker compose down",
    "curl -X DELETE https://a/b", "curl -d x=1 https://a", "ssh root@h uptime", "rsync -a --delete a/ b/", "mail -s hi a@b.c", "apt-get remove nginx",
    "chmod -R 777 /", "psql -c 'DROP TABLE users'", "python3 - <<'E'\nimport shutil; shutil.rmtree('x')\nE", "git \\\npush", "npm publish"])
    assert.equal(shell(command), true, command);
  for (const name of ["self_restart", "email_send", "skill_execute", "os_git_rollback", "computer_use", "evolution_apply"]) assert.equal(risky(name, {}), true, name);
  assert.equal(risky("job_start", { kind: "shell", command: "git push" }), true);
  assert.equal(risky("job_start", { kind: "python", file: "a.py", args: ["rm"] }), true);
  assert.equal(risky("python_execute", { code: "import os\nos.remove('a')" }), true);
  assert.equal(risky("workspace_tool", { tool: "email_send" }), true);
});

test("review findings: wrapper input, more everyday forms, fewer false alarms", () => {
  assert.equal(risky("workspace_tool", { tool: "os_shell_exec", input: { command: "rm -rf x" } }), true);
  assert.equal(risky("workspace_tool", { tool: "os_file_edit", input: { path: "src/a.ts" } }), false);
  for (const command of ["curl -sX DELETE u", "curl -sd a=1 u", "curl --json '{}' u", "curl \"u?a=1&b=2\" -X DELETE", "python3 -c 'subprocess.run([\"git\",\"push\"])'",
    "git checkout HEAD -- a.ts", "git checkout -f", "git switch -f main", "git worktree remove --force x", "fuser -k 3000/tcp", "nginx -s stop",
    "/etc/init.d/nginx restart", "npm restart", "php artisan migrate:fresh", "redis-cli del k", "mysql -e 'TRUNCATE users'", "pnpm publish",
    "npm run deploy", "gh issue create -t x", "echo X=1 > .env", "sed -i s/a/b/ /etc/nginx/nginx.conf", "echo k | tee -a ~/.ssh/authorized_keys",
    "sudo passwd root", "echo hi | mail -s x a@b.c", "git commit -m \"$(rm -rf x)\""]) assert.equal(shell(command), true, command);
  for (const command of ["git commit -m \"fix reset password\"", "cat /etc/passwd", "ls src/mail", "echo ok > out.txt", "curl -s -o f https://a"])
    assert.equal(shell(command), false, command);
  assert.equal(risky("os_file_edit", { path: "src/hooks/useAuth.ts" }), false);
  assert.equal(risky("telegram_channel_status", {}), false);
  const started = Date.now();
  for (const word of ["git ", "curl ", "docker ", "kubectl "]) shell(word.repeat(2000));
  assert.ok(Date.now() - started < 3000);
});

test("sensitive files and external tools ask", () => {
  for (const path of [".env", "a/.env.production", ".git/config", "/root/.ssh/authorized_keys", "/etc/nginx/nginx.conf", "a/.husky/pre-commit", "x.service"])
    assert.equal(risky("os_file_edit", { path }), true, path);
  assert.equal(risky("os_file_edit", { path: "/etc/viper/data/output/a.md" }), false);
  assert.equal(risky("os_file_write", {}), true);
  assert.equal(risky("os_git_status", {}, { serverId: "hub-x", connectionId: "hub-x-1" }), true);
});

test("unknown stored modes fall back to asking", () => {
  assert.deepEqual(["ask_risky", "always_allow", "yolo", null].map(parseApprovalMode), ["ask_risky", "always_allow", "ask", "ask"]);
});
