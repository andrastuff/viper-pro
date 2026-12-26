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

// Audit 2026-12-26: each of these ran without approval. The first group was proven to write or delete a file.
test("spellings that slipped past a list of bad flags ask", () => {
  for (const command of [
    "sort --outpu=out in", "test -v 'a[$(touch x)]'", "[ -v 'a[$(touch x)]' ]", "printf -v 'a[$(touch x)]' y",
    "printf '%n' 'a[$(touch x)]'", "printf '%-3ln' 'a[$(touch x)]'", "ls #'\ntouch x #'", "find f $'-delete'", "find f $\"-delete\"",
    "find f {-delete,}", "find f ${x:=-delete}", "echo -delete; find f $_", "find f \"$_\"", "echo a | uniq - out", "uniq a*",
    "echo a | sed -n -e 1p --expression='w out'", "echo a | sed -n -l 5 'w out'", "sed -n -ne 'w out' 1p", "tree -ao out .", "echo ${x@P}",
    "date 010100002030", "date --se=2030-01-01", "date -u 010100002030", "date -d now 010100002030", "date -r -d 010100002030",
    "ip link s dev eth0 down", "ip a a 10.0.0.9/24 dev eth0", "ip -batch f", "ip netns exec x sh", "ip",
    "rg --hostname-bin=x --hyperlink-format=default a", "journalctl --cursor-file=x", "journalctl --vacuu-size=1M", "journalctl --rot",
    "systemctl --type status stop nginx", "systemctl -p -n stop status", "systemctl -H host status", "systemctl -p status stop nginx",
    "docker --context ps rm -f x", "docker -H tcp://h ps", "service ../../tmp/x status", "service .. status", "ss -D out", "lsof -D b/tmp/x",
    "sed -n 1p --in-pl f", "apt-cache policy -o Dir::Cache::pkgcache=/tmp/x", "dpkg -l --root=/tmp/x", "file --comp -m x",
    "sort *", "find *", "find . ''*", "sort -[o]x f", "echo $(id)", "echo \"$(id)\"", "echo $[1]", "echo \"$HOME\"", "/tmp/bin/cat f",
  ]) ask(command);
});

test("stricter options keep everyday lookups approval-free", () => {
  for (const command of [
    "grep -n 'foo$' a.ts", "grep -n \"foo$\" a.ts | head -3", "grep -rn \"a\\|b\\.c\" src", "ls x; echo \"exit $?\"", "ls *", "grep -l x src/*.ts",
    "find src -maxdepth 2 \\( -name '*.ts' -o -name *.js \\) -mmin -30 -printf '%p\\n'", "find / -xdev -perm -4000 -type f 2>/dev/null",
    "sort -t: -k2,2nr f", "sort -t ',' -k 2 f", "sort -rn | uniq -c", "du -sh * | sort -rh", "date -u '+%F %T'", "date -d '1 day ago' +%s", "date",
    "ip a", "ip -br addr show", "ip route get 1.1.1.1", "ss -tlnpH", "tree -L 2 -I node_modules", "sed -n -e 1p -e '5,$p' f",
    "systemctl -p ActiveState show nginx", "systemctl show nginx -p ActiveState --value", "systemctl list-units --type=service --state=running --no-pager",
    "systemctl --failed", "journalctl -u a.service -n 50 --since '-1 hour' --no-pager", "docker logs --since 10m x", "docker images -q",
    "[ -f a ] && echo ada", "test 1 -eq 1", "printf '%s\\n' x", "lsof -nP -i :80", "rg -n --glob='*.ts' foo src", "dpkg -l nginx", "echo a#b '#c'",
  ]) ok(command);
});
