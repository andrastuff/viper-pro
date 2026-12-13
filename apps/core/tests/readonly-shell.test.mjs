import test from "node:test";
import assert from "node:assert/strict";
import { autoApprovedReadOnlyShell, isReadOnlyShellCommand } from "../src/runtime/readonly-shell.ts";

const ok = (command) => assert.equal(isReadOnlyShellCommand(command, "linux"), true, command);
const ask = (command) => assert.equal(isReadOnlyShellCommand(command, "linux"), false, command);

test("lookups run without approval", () => {
  ok("grep -rn \"maxSteps\" src --include=*.ts | head -20");
  ok("cd /etc/viper/src/apps/core && ls tests | grep -i policy");
  ok("cat package.json");
  ok("sed -n 30,72p src/config/env.ts");
  ok("sed -n '1,40p;90,100p' a.ts");
  ok("find . -name '*.ts' -not -path './node_modules/*' | wc -l");
  ok("rg -n 'a;b|c' src 2>/dev/null");
  ok("journalctl -u viper-core --since '-1 hour' --no-pager 2>&1 | tail -50");
  ok("systemctl status viper-core.service; ss -ltnp");
  ok("tail -5 .viper/logs/service.log; systemctl show -p ActiveEnterTimestamp viper-core.service");
  ok("grep -c x f >/dev/null || echo none");
  ok("docker ps --format '{{.Names}}'");
  ok("echo '=== last reboot ==='; who -b 2>/dev/null; uptime -s 2>/dev/null; echo; systemctl show viper-core.service -p NRestarts -p ActiveEnterTimestamp 2>/dev/null; ls -la --time-style=full-iso dist/main.js 2>/dev/null");
  // Verbatim from the DeepSeek eval run that stalled on approval (2026-12-13).
  ok("echo '=== systemctl status viper-core ==='; systemctl status viper-core.service --no-pager --full 2>&1 | head -40; echo; echo '=== supervisorctl status ==='; supervisorctl status 2>&1 | head -40");
  ok("echo '=== viper-core process start time ==='; ps -eo pid,lstart,etime,args 2>/dev/null | grep -iE 'viper|node.*service|dist/|core' | grep -v grep | head -30");
  ok("pgrep -af node");
  ok("service nginx status");
  ok("supervisorctl tail laravel-worker stderr");
  // Reading a file into stdin is as read-only as passing it as an argument (DeepSeek eval, 2026-12-13).
  ok("cat /proc/1/comm; echo '---'; tr '\\0' ' ' < /proc/1/cmdline; echo");
  ok("cat < /etc/passwd");
  ok("wc -l < '/var/log/nginx/access.log' 2>/dev/null");
  ok("sort < data.csv | uniq -c | head");
  ok("grep -c x 0< f");
});

test("anything that writes, executes or escapes still asks", () => {
  for (const command of [
    "rm -rf /tmp/x", "cat a > b", "echo x >> f", "grep x f | tee out", "ls; rm f", "ls && npm install",
    "cat $(which node)", "echo `id`", "find . -name x -delete", "find . -exec rm {} \\;", "sed -i s/a/b/ f",
    "sed -n 'w out' f", "sed 's/a/b/' f", "sort -o out in", "sort --compress-program=sh f", "uniq in out",
    "git status", "git log", "awk '{system(\"id\")}' f", "xargs rm < list", "node -e 1", "python3 x.py", "./run.sh",
    "PAGER=sh journalctl", "systemctl restart viper-core", "docker run alpine", "ls &", "cat <<EOF\nx\nEOF",
    "cat <> f", "cat <&3", "cat < <(id)", "cat <", "cat < > /dev/null", "cat <a>b", "cat 3< f", "cat x<f",
    "cat < /dev/tcp/1.2.3.4/80", "cat < '/dev/udp/1.2.3.4/53'", "tr a b < f > out", "xargs rm < f", "sh < script.sh",
    "ss -K dst 1.2.3.4", "date -s 2020-01-01", "hostname evil", "ip link set eth0 down",
    "tree -o out", "rg --pre sh x", "ls\nrm x", "(rm x)", "ls 3>out", "grep x f 1>out", "", "   ",
    "bash -c 'ls'", "env", "cat 'unterminated",
    "supervisorctl", "supervisorctl restart all", "supervisorctl stop x", "supervisorctl -c /tmp/x.conf status",
    "supervisorctl -s http://h:9001 status", "service nginx restart", "service nginx", "pkill node",
  ]) ask(command);
});

test("off switch, Docker-required operators and PowerShell keep approvals", () => {
  const args = { command: "ls -la" };
  assert.equal(autoApprovedReadOnlyShell({ requireDocker: false }, "os_shell_exec", args, {}, "linux"), true);
  assert.equal(autoApprovedReadOnlyShell({ requireDocker: false }, "os_shell_exec", args, { VIPER_AUTO_APPROVE_READONLY_SHELL: "off" }, "linux"), false);
  assert.equal(autoApprovedReadOnlyShell({ requireDocker: true }, "os_shell_exec", args, {}, "linux"), false);
  assert.equal(autoApprovedReadOnlyShell({ requireDocker: false }, "os_shell_exec", args, {}, "win32"), false);
  assert.equal(autoApprovedReadOnlyShell({ requireDocker: false }, "sandbox_exec", args, {}, "linux"), false);
});
