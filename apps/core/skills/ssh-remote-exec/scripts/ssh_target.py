"""Where and as whom to connect, without paramiko (so it can be tested anywhere).

- ~/.ssh/config: a small subset of OpenSSH rules. Host patterns with * and ?, negation with !, first value wins,
  Include (relative to ~/.ssh, globs, nested up to 8 levels), keywords HostName, User, Port, IdentityFile
  (several allowed), ProxyJump (detected only). Match blocks are skipped. Viper never stores server addresses: an alias
  in the owner's own config is enough (`--host prod-web`).
- Key choice: --key, else the config's IdentityFile entries, else the usual defaults that exist.
- Errors: a short, specific reason instead of a raw exception, so the next step is clear.
"""
import fnmatch, glob, os, shlex

DEFAULT_KEYS = ("id_ed25519", "id_ecdsa", "id_rsa")


def _matches(patterns, host):
    ok = False
    for pattern in patterns:
        if pattern.startswith("!"):
            if fnmatch.fnmatchcase(host, pattern[1:]):
                return False
        elif fnmatch.fnmatchcase(host, pattern):
            ok = True
    return ok


MAX_INCLUDE_DEPTH = 8
SSH_DIR = os.path.join("~", ".ssh")


def _include_paths(value, base_dir):
    """Files named by an Include line: relative to ~/.ssh, ~ expanded, globs sorted like OpenSSH."""
    paths = []
    for pattern in shlex.split(value, posix=(os.name != "nt")):  # posix mode eats Windows backslashes
        pattern = pattern.strip('"')
        pattern = os.path.expanduser(pattern)
        if not os.path.isabs(pattern):
            pattern = os.path.join(os.path.expanduser(base_dir), pattern)
        paths.extend(sorted(glob.glob(pattern)))
    return paths


def _read(path):
    try:
        with open(path, encoding="utf-8") as handle:
            return handle.read()
    except OSError:
        return ""


def _apply(found, key, value):
    if key == "identityfile":
        found.setdefault("identityfile", []).append(value)
    elif key in ("hostname", "user", "port", "proxyjump") and key not in found:
        found[key] = value


def _walk(text, host, found, base_dir, depth):
    """One config file; Include is read in place, so the first value still wins across files."""
    block = ["*"]
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split(None, 1)  # keyword and value may be separated by any whitespace (tab) or '='
        key = parts[0]
        value = parts[1] if len(parts) > 1 else ""
        if "=" in key:
            key, _, rest = key.partition("=")
            value = (rest + " " + value).strip()
        elif value.startswith("="):
            value = value[1:]
        key, value = key.lower(), value.strip()
        if key == "host":
            block = shlex.split(value) or ["*"]
        elif key == "match":
            block = ["!*"]  # Match blocks are not supported: skip them rather than misapply
        elif not _matches(block, host):
            continue
        elif key == "include":
            if depth < MAX_INCLUDE_DEPTH:
                for path in _include_paths(value, base_dir):
                    _walk(_read(path), host, found, base_dir, depth + 1)
        else:
            _apply(found, key, value.strip('"'))


def parse_config(text, host, base_dir=SSH_DIR):
    """Settings for `host` from ssh_config text: {'hostname', 'user', 'port', 'proxyjump', 'identityfile': [...]}."""
    found = {}
    _walk(text, host, found, base_dir, 0)
    return found


def read_config(path=None):
    path = os.path.expanduser(path or os.path.join("~", ".ssh", "config"))
    try:
        with open(path, encoding="utf-8") as handle:
            return handle.read()
    except OSError:
        return ""


def _expand(path, host, user):
    return os.path.expanduser(path.replace("%d", os.path.expanduser("~")).replace("%h", host).replace("%r", user))


def resolve(alias, user=None, port=None, key=None, config_text="", home_keys=None, base_dir=SSH_DIR):
    """Connection target: explicit options win over ~/.ssh/config, which wins over defaults."""
    cfg = parse_config(config_text, alias, base_dir) if config_text else {}
    hostname = cfg.get("hostname", alias).replace("%h", alias)
    user = user or cfg.get("user") or "root"
    port = int(port or cfg.get("port") or 22)
    if key:
        keys = [os.path.expanduser(key)]
    elif cfg.get("identityfile"):
        keys = [_expand(item, hostname, user) for item in cfg["identityfile"]]
    else:
        keys = home_keys if home_keys is not None else default_keys()
    return {"alias": alias, "hostname": hostname, "user": user, "port": port, "keys": keys,
            "proxyjump": cfg.get("proxyjump"), "from_config": bool(cfg)}


def default_keys():
    base = os.path.expanduser(os.path.join("~", ".ssh"))
    return [os.path.join(base, name) for name in DEFAULT_KEYS if os.path.exists(os.path.join(base, name))]


def explain(error, target):
    """A specific reason and what to do next, for the common connection failures."""
    name, text = type(error).__name__, str(error)
    where = "%s@%s:%s" % (target["user"], target["hostname"], target["port"])
    if name == "BadHostKeyException":
        return "HOST KEY CHANGED for %s: possible man-in-the-middle or a reinstalled server. Stop; ask the owner to verify before updating known_hosts." % where
    if "not found in known_hosts" in text:
        return "HOST KEY UNKNOWN for %s: first connection. After the owner confirms the server, run once with --accept-new." % where
    if name == "PasswordRequiredException" or "encrypted" in text.lower() and "key" in text.lower():
        return "KEY NEEDS A PASSPHRASE: set SSH_KEY_PASSPHRASE in the environment of this command (never in chat)."
    if name == "AuthenticationException":
        tried = ", ".join(os.path.basename(k) for k in target["keys"]) or "no key file"
        if target.get("agent"):
            tried += " + ssh-agent"
        return "AUTH FAILED for %s: the server rejected the key(s) (%s). Check the user and authorized_keys." % (where, tried)
    if name in ("NoValidConnectionsError", "timeout", "TimeoutError", "socket.timeout", "gaierror", "ConnectionRefusedError"):
        return "UNREACHABLE %s: %s (network, firewall, wrong port or host down)." % (where, text or name)
    return "CONNECT ERROR %s: %s: %s" % (where, name, text)
