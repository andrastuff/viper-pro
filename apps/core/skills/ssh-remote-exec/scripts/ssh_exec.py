#!/usr/bin/env python3
"""Run a bash script (stdin) or one command on a remote Linux host over SSH with paramiko.

Why: on some Windows hosts ssh.exe fails silently (exit 255, empty stderr) when called from tools.
Safe defaults: key auth only, no agent, host key checked against known_hosts (use --accept-new only
for a first connection the owner knows), remote command wrapped with nice/ionice/timeout,
output size capped and optionally saved to a file. Secrets are never printed by this script.

Usage:
  python ssh_exec.py --host H|ALIAS [--user U] [--key FILE] [--port P] [--config FILE]
                     (--script file.sh [--args "--no-discover"] | --cmd "uptime")
                     [--timeout 300] [--out result.txt] [--max-chars 20000] [--accept-new]
                     [--no-nice] [--max-load N]
Exit codes: 0 ok, 2 usage/connect error, 3 remote non-zero, 4 refused because host is busy.
"""
import argparse, os, shlex, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ssh_target import explain, read_config, resolve  # noqa: E402


def main():
    # Windows consoles (cp1252) raise UnicodeEncodeError on non-ASCII remote output after the command already ran
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors="replace")
        except Exception:  # noqa
            pass
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", required=True, help="host name, IP or an alias from ~/.ssh/config")
    ap.add_argument("--user", help="default: ~/.ssh/config User, else root")
    ap.add_argument("--port", type=int, help="default: ~/.ssh/config Port, else 22")
    ap.add_argument("--key", help="default: ~/.ssh/config IdentityFile, else id_ed25519/id_ecdsa/id_rsa that exist")
    ap.add_argument("--config", help="ssh config file (default ~/.ssh/config)")
    ap.add_argument("--no-agent", action="store_true", help="do not use a running ssh-agent / Keychain / Pageant for login")
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--script")
    g.add_argument("--cmd")
    ap.add_argument("--args", default="")
    ap.add_argument("--timeout", type=int, default=300)
    ap.add_argument("--out")
    ap.add_argument("--max-chars", type=int, default=20000)
    ap.add_argument("--accept-new", action="store_true")
    ap.add_argument("--no-nice", action="store_true")
    ap.add_argument("--max-load", type=float, default=None,
                    help="refuse when load1/cpus >= this value; default 0.8 for --script, off for --cmd (0 disables)")
    # argparse rejects a value that starts with '-' (e.g. --args --limit=4000); glue it as --args=VALUE
    argv = sys.argv[1:]
    for i, tok in enumerate(argv):
        if tok == "--args" and i + 1 < len(argv) and argv[i + 1].startswith("-"):
            argv[i:i + 2] = ["--args=" + argv[i + 1]]
            break
    a = ap.parse_args(argv)
    # Heavy work (a script such as the audit) waits for a calm host; a short --cmd is how a busy host gets diagnosed.
    if a.max_load is None:
        a.max_load = 0.8 if a.script else 0.0

    try:
        import paramiko
    except ImportError:
        print("ERROR: paramiko missing; python_environment_prepare(project, ['paramiko'])"); return 2

    target = resolve(a.host, a.user, a.port, a.key, read_config(a.config))
    if target["proxyjump"]:
        print("ERROR: ProxyJump in ~/.ssh/config is not supported by this script; connect to the jump host directly."); return 2
    # A running agent (ssh-agent, macOS Keychain, Windows OpenSSH agent or Pageant) is used for login only; it is never
    # forwarded to the server.
    target["agent"] = not a.no_agent and (bool(os.environ.get("SSH_AUTH_SOCK")) or os.name == "nt")
    # OpenSSH skips IdentityFile entries that do not exist; paramiko raises FileNotFoundError instead
    target["keys"] = [k for k in target["keys"] if os.path.isfile(k)]
    if not target["keys"] and not target["agent"]:
        print("ERROR: no SSH key found (~/.ssh/id_ed25519, id_ecdsa, id_rsa) and no ssh-agent; pass --key or set IdentityFile in ~/.ssh/config."); return 2
    print("target: %s@%s:%s%s" % (target["user"], target["hostname"], target["port"], " (from ~/.ssh/config)" if target["from_config"] else ""))
    c = paramiko.SSHClient()
    c.load_system_host_keys()
    kh = os.path.expanduser(os.path.join("~", ".ssh", "known_hosts"))
    if os.path.exists(kh):
        c.load_host_keys(kh)
    c.set_missing_host_key_policy(paramiko.AutoAddPolicy() if a.accept_new else paramiko.RejectPolicy())
    try:
        c.connect(target["hostname"], port=target["port"], username=target["user"], timeout=10, banner_timeout=15,
                  auth_timeout=15, allow_agent=target["agent"], look_for_keys=False, key_filename=target["keys"] or None,
                  passphrase=os.environ.get("SSH_KEY_PASSPHRASE") or None)
    except Exception as e:  # noqa
        print(explain(e, target)); return 2
    if a.accept_new:
        # Trust on first use only: keep the key, so later runs verify it instead of trusting again.
        os.makedirs(os.path.dirname(kh), exist_ok=True)
        c.save_host_keys(kh)

    def run(cmd, t=30, stdin=None):
        ch = c.get_transport().open_session(); ch.settimeout(t)
        ch.set_combine_stderr(True)  # otherwise stderr is dropped (errors invisible) and can stall the channel
        ch.exec_command(cmd)
        if stdin is not None:
            ch.sendall(stdin.encode()); ch.shutdown_write()
        out = b""
        try:
            while True:
                d = ch.recv(65536)
                if not d: break
                out += d
        except Exception:
            out += b"\n[TIMEOUT/READ ERROR]"
            ch.close()  # recv_exit_status() would block forever on a channel that is still running
            return 124, out.decode(errors="replace")
        return ch.recv_exit_status(), out.decode(errors="replace")

    if a.max_load > 0:
        rc, o = run("awk '{print $1}' /proc/loadavg; nproc")
        try:
            l, n = o.split()[:2]
            if float(l) / max(1, int(n)) >= a.max_load:
                print("REFUSED: host busy load1=%s cpus=%s (>= %.2f per cpu). Do not retry in a loop." % (l, n, a.max_load))
                c.close(); return 4
        except Exception:
            print("WARN: load gate could not be evaluated")
    prefix = "" if a.no_nice else "nice -n 19 ionice -c3 "
    if a.script:
        body = open(a.script, newline="").read().replace("\r", "")
        remote = "%stimeout %d bash -s -- %s" % (prefix, a.timeout, a.args)
        rc, o = run(remote, a.timeout + 20, body)
    else:
        rc, o = run("%stimeout %d bash -c %s" % (prefix, a.timeout, shlex.quote(a.cmd)), a.timeout + 20)
    c.close()
    if a.out:
        with open(a.out, "w", encoding="utf-8") as f: f.write(o)
        print("saved %d chars to %s" % (len(o), a.out))
    print(o[:a.max_chars])
    if len(o) > a.max_chars:
        print("\n[TRUNCATED: %d of %d chars shown; read the --out file in ranges]" % (a.max_chars, len(o)))
    return 0 if rc == 0 else 3


if __name__ == "__main__":
    sys.exit(main())
