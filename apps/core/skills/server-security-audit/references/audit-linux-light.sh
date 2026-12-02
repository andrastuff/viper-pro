#!/usr/bin/env bash
# READ-ONLY Linux audit snapshot for a server the owner authorized. Send explicitly over SSH (never implicit).
# Usage (stdin): ssh -o BatchMode=yes USER@HOST 'timeout 600 bash -s -- [OPTIONS] [/abs/path/.env ...]' < audit-linux-light.sh
# Options:
#   --show-secrets   print secret values as-is (default: masked; only when the owner asks, then advise rotation)
#   --no-discover    only the .env files given (default: every .env on the whole filesystem)
#   --limit=N        max lines printed per check (default 1000, max 20000). Use e.g. --limit=4000 on hosts with
#                    many containers, otherwise DOCKER/ENV output is cut and the run is PARTIAL.
# Secret values are masked unless --show-secrets. Stops if available RAM < 1000 MB or load1 >= CPUs; lowest
# CPU/IO priority, a timeout per check. A probe without an answer prints UNKNOWN/PARTIAL, never zero.
export LC_ALL=C
set -o pipefail
MASK=1; DISC=1; ENVS=(); LIMIT=1000
for a in "$@"; do
  case "$a" in
    --show-secrets) MASK=0 ;;
    --no-discover) DISC=0 ;;
    --limit=*) LIMIT="${a#--limit=}"; case "$LIMIT" in ''|*[!0-9]*) echo "STOP: --limit needs a number"; exit 2 ;; esac; [ "$LIMIT" -gt 20000 ] && LIMIT=20000 ;;
    /*) case "${a##*/}" in .env|.env.*) ENVS+=("$a") ;; *) echo "STOP: expected a .env file: $a"; exit 2 ;; esac ;;
    *) echo "STOP: unknown or relative argument: '$a'"; exit 2 ;;
  esac
done
if ! command -v timeout >/dev/null 2>&1 || [ "$(uname -s </dev/null 2>/dev/null)" != Linux ]; then
  echo 'STOP: Linux and timeout are required.'; exit 2
fi
renice -n 19 $$ </dev/null >/dev/null 2>&1 || :
if command -v ionice >/dev/null 2>&1; then ionice -c3 -p $$ </dev/null >/dev/null 2>&1 || :; fi

mem=$(timeout 8 free -m </dev/null 2>/dev/null | awk '/^Mem:/ {print $7; exit}')
load=$(timeout 8 uptime </dev/null 2>/dev/null | awk -F 'load averages?: ' 'NF > 1 {split($2,a,","); print a[1]}')
cpus=$(timeout 8 getconf _NPROCESSORS_ONLN </dev/null 2>/dev/null)
if ! [[ $mem =~ ^[0-9]+$ && $load =~ ^[0-9]+([.][0-9]+)?$ && $cpus =~ ^[1-9][0-9]*$ ]]; then
  echo 'STOP: memory, load or CPU count unavailable; no further checks.'; exit 2
fi
echo "HEALTH: available_mb=$mem load1=$load cpus=$cpus mask_secrets=$MASK discover=$DISC"
if [ "$mem" -lt 1000 ] || ! awk -v l="$load" -v c="$cpus" 'BEGIN {exit !(l < c)}'; then
  echo 'STOP: low memory or high load; no further checks.'; exit 2
fi

partial=0
# chk TITLE FN [required] [seconds]: prints at most LIMIT lines; a timeout, overflow or failed required check marks PARTIAL.
chk() {
  local title=$1 fn=$2 required=${3:-} secs=${4:-20} out rc lines
  echo "===== $title ====="
  out=$(timeout -k 5 "$secs" bash -o pipefail -c "$fn" </dev/null 2>&1); rc=$?
  lines=$(printf '%s\n' "$out" | wc -l)
  printf '%s\n' "$out" | head -"$LIMIT"
  if [ "$rc" -eq 124 ] || [ "$rc" -eq 137 ]; then echo "FAILED, TIMED OUT OR TRUNCATED: $title timed out"; partial=1
  elif [ "$lines" -gt "$LIMIT" ]; then echo "FAILED, TIMED OUT OR TRUNCATED: $title has $lines lines"; partial=1
  elif printf '%s\n' "$out" | grep -qE '^PARTIAL:|: UNKNOWN \('; then echo "FAILED, TIMED OUT OR TRUNCATED: $title has UNKNOWN/PARTIAL values"; partial=1
  elif [ "$rc" -ne 0 ] && [ -n "$required" ]; then echo "FAILED, TIMED OUT OR TRUNCATED: $title exit $rc"; partial=1; fi
}
unk(){ case $1 in 124|137) echo timeout ;; *) echo "exit $1" ;; esac; }
# maskfile: a credential file (key, .pgpass, ...) shows only its kind and size unless --show-secrets.
maskfile(){
  if [ "$MASK" -eq 0 ]; then cat; return 0; fi
  local body; body=$(cat)
  printf '%s\n' "$body" | grep -m1 -E '^-----BEGIN' || :
  echo "***MASKED: $(printf '%s\n' "$body" | wc -l) lines; --show-secrets to print***"
}
# mask: hides values of secret-named NAME=/NAME: (export, indented, quoted, JSON, --flag), multi-line quoted/PEM
# values, URL user:pass@, mysql -p, curl -u, Bearer and known token shapes (env files, container env, cron).
mask(){
  [ "$MASK" -eq 0 ] && { cat; return 0; }
  awk -v q="'" '
function r(s,re,sep,mn,tl,  o,a,n,p,k,v,c){o="";while(match(tolower(s),re)){a=RSTART;n=RLENGTH;p=substr(s,a,n);match(tolower(p),sep);k=RSTART+RLENGTH-1
v=substr(p,k+1,n-k-tl);c=substr(v,1,1);if(length(v)<mn||index(v,M))o=o substr(s,1,a+n-1);else{if(index(X,c))v=c M (length(v)>1&&substr(v,length(v))==c?c:"");else v=M
o=o substr(s,1,a-1) substr(p,1,k) v substr(p,n-tl+1)};s=substr(s,a+n)};return o s}
BEGIN{M="***MASKED***";N="[a-z0-9_.-]*(pass|secret|token|key|pwd|credential|private|salt|auth|dsn|cookie|signature)[a-z0-9_.-]*"
X="\"" q;Q="[" X "]";S="(\"[^\"]*\"?|" q "[^" q "]*" q "?|";PEM="-----begin [a-z0-9 ]*private key[a-z ]*-----";T="(gh[pousr]_|github_pat_|glpat-|xox[abprs]-|sk-|akia|eyj)"}
{l=tolower($0)}
w!=""{if((w=="-")?(l~/-----end/):index($0,w)){print M " (" c+1 " more lines)";w=""}else c++;next}
match(l,"^[ \t]*(export[ \t]+)?" Q "?" N Q "?[ \t]*(=|:([ \t]|$))"){h=substr($0,1,RLENGTH);v=substr($0,RLENGTH+1);sub(/^[ \t]+/,"",v);if(v==""){print;next}
x=substr(v,1,1);c=0;if(index(X,x)&&!index(substr(v,2),x))w=x;else if(l~PEM&&l!~/-----end/)w="-";print h M;next}
{s=$0;if(match(l,PEM)){s=substr(s,1,RSTART+RLENGTH-1) M;c=0;if(l!~/-----end/)w="-"}
s=r(s,"[a-z][a-z0-9+.-]*://[^/ \t@" X "]+@","://([^:@]*:)?",1,1);s=r(s,"(^|[^a-z0-9_.-])" N "=" S "[^ \t" X "&;|,]+)","=",1,0)
s=r(s,Q "?" N Q "?[ \t]*:[ \t]*" S "[^" X ",}]+)",":[ \t]*",1,0);s=r(s,"(^|[ \t])--?" N "[ \t]+" S "[^ \t" X "-][^ \t]*)","-[a-z0-9_.-]*[ \t]+",1,0)
if(l~/mysql|mariadb/)s=r(s,"[ \t]-p[^ \t]+","-p",1,0);s=r(s,"[ \t](-u|--user)[ \t]*" Q "?[^ \t:" X "]+:[^ \t" X "]+",":",1,0)
s=r(s,"(bearer|basic)[ \t]+[a-z0-9._~+/=-]+","(bearer|basic)[ \t]+",8,0);print r(s,"(^|[^a-z0-9])" T "[a-z0-9_.-]+",T,12,0)}
END{if(w!="")print M " (" c " more lines)"}'
}
# Never walk network/FUSE/automount mounts or removable media (slow, can hang, not this host's data).
PRUNE='\( -path /proc -o -path /sys -o -path /dev -o -path /run -o -path /snap -o -path /mnt -o -path /media -o -path /var/lib/docker/overlay2 -o -path /var/lib/docker/image -o -path /var/lib/containerd'
NETFS='nfs|nfs4|cifs|smb3|smbfs|autofs|9p|ceph|glusterfs|lustre|afs|davfs|sshfs|fuse|fuse.sshfs|fuse.s3fs|fuse.rclone'
for t in ${NETFS//|/ }; do PRUNE+=" -o -fstype $t"; done
skipped=$(awk -v r="^($NETFS|fuse[.].*)\$" '$3 ~ r && $2 !~ /\/ {print $2}' /proc/mounts 2>/dev/null | sort -u)
for m in $skipped; do PRUNE+=" -o -path $(printf %q "$m")"; done
PRUNE+=' \) -prune -o'
echo "NOT_SCANNED: /proc /sys /dev /run /snap /mnt /media, image layers, network/FUSE mounts: ${skipped//$'\n'/ }"

f_os(){ . /etc/os-release 2>/dev/null; echo "$PRETTY_NAME"; uname -sr; ls /var/run/reboot-required 2>/dev/null; return 0; }
f_disk(){ df -h / 2>/dev/null; df -i / 2>/dev/null | tail -1; return 0; }
f_users(){
  awk -F: '$3==0{print "uid0: "$1}' /etc/passwd
  awk -F: '$7!~/(nologin|false|sync|halt|shutdown)$/{print "shell: "$1":"$3}' /etc/passwd
  awk -F: '($2==""){print "EMPTY PASSWORD: "$1}' /etc/shadow 2>/dev/null
  for u in $(awk -F: '$7!~/(nologin|false)$/{print $1}' /etc/passwd); do
    g=$(id -nG "$u" 2>/dev/null | tr ' ' '\n' | grep -xE 'root|docker|disk|shadow|sudo|wheel' | tr '\n' ' ')
    [ -n "$g" ] && echo "privileged groups: $u -> $g"
  done
  cat /etc/sudoers /etc/sudoers.d/* 2>/dev/null | grep -vE '^\s*(#|$)' | sed 's/^/sudoers: /'
  return 0
}
f_sshd(){
  sshd -T 2>/dev/null | grep -Ei '^(port|permitrootlogin|passwordauthentication|kbdinteractiveauthentication|pubkeyauthentication|permitemptypasswords|x11forwarding|allowtcpforwarding|maxauthtries|allowusers|allowgroups) '
  for f in /etc/ssh/sshd_config.d/*.conf; do
    [ -f "$f" ] && { echo "--- $f"; grep -vE '^\s*(#|$)' "$f" | head -30; }
  done
  return 0
}
f_authkeys(){ for f in /root/.ssh/authorized_keys /home/*/.ssh/authorized_keys; do [ -f "$f" ] && { echo "--- $f ($(stat -c '%a %U:%G mtime=%y' "$f" 2>/dev/null))"; grep -vE '^\s*(#|$)' "$f" | cut -c1-200; }; done; return 0; }
f_logins(){
  local rc
  timeout -k 3 15 journalctl -u ssh -u sshd -o cat --since '7 days ago' --no-pager 2>/dev/null | awk '
    /Accepted /{
      u=""; ip="";
      for (i=1;i<=NF;i++) { if ($i=="for" && i<NF) u=$(i+1); else if ($i=="from" && i<NF) ip=$(i+1); }
      if (u!="" && ip!="") print u, ip;
    }' | sort | uniq -c | sort -rn | head -15; rc=${PIPESTATUS[0]}
  [ "$rc" -eq 0 ] || echo "PARTIAL: accepted logins 7d not verified ($(unk "$rc"))"
  timeout -k 3 15 journalctl -u ssh -u sshd -o cat --since '24 hours ago' --no-pager 2>/dev/null | awk '
    tolower($0) ~ /(failed|invalid user)/ {
      lines++;
      if (match($0, /([0-9]{1,3}\.){3}[0-9]{1,3}/)) { ip=substr($0, RSTART, RLENGTH); ips[ip]++ }
    }
    END {
      n=0; for (k in ips) n++;
      printf "failed_log_lines_24h=%d unique_source_ips_24h=%d\n", lines+0, n;
      for (k in ips) printf "%d %s\n", ips[k], k | "sort -rn | head -5 | sed \"s/^/top_failed_ip: /\"";
    }'; rc=${PIPESTATUS[0]}
  [ "$rc" -eq 0 ] || echo "PARTIAL: failed logins 24h not verified ($(unk "$rc"))"
  w -h 2>/dev/null | head -20; return 0
}
f_listen(){ ss -H -lntup | awk '{print $1,$5,$7}' | cut -c1-120 | sort -u; }
f_fw(){
  ufw status verbose 2>/dev/null | head -20
  iptables -S 2>/dev/null | head -30
  iptables -S DOCKER-USER 2>/dev/null | head -20
  fail2ban-client status 2>/dev/null | head -5
  return 0
}
f_units(){ systemctl --failed --no-legend --no-pager 2>/dev/null; return 0; }
f_pkgs(){
  for p in openssh-server nginx apache2 docker-ce containerd.io redis-server sudo libc6 openssl; do dpkg-query -W '-f=${binary:Package} ${Version}\n' "$p" 2>/dev/null; done
  local sim rc j
  if command -v apt-get >/dev/null; then
    stat -c 'apt_lists_mtime: %y' /var/lib/apt/lists 2>/dev/null
    sim=$(timeout -k 5 40 apt-get -s dist-upgrade 2>/dev/null); rc=$?
    if [ "$rc" -eq 0 ]; then
      echo "upgradable_pkgs: $(printf '%s\n' "$sim" | grep -c '^Inst ') (simulated dist-upgrade, incl. kept back)"
      j=$(printf '%s\n' "$sim" | awk '/^Inst / && tolower($0) ~ /security/ {print $2}' | tr '\n' ' '); echo "security_pkgs: ${j:-none}"
      j=$(timeout -k 3 10 apt-mark showhold 2>/dev/null | tr '\n' ' '); echo "held_pkgs: ${j:-none}"
    else echo "upgradable_pkgs: UNKNOWN ($(unk "$rc"))"; echo "security_pkgs: UNKNOWN ($(unk "$rc"))"; fi
  fi
  if command -v pro >/dev/null; then
    j=$(timeout -k 3 20 pro security-status --format json 2>/dev/null); rc=$?
    if [ "$rc" -eq 0 ]; then echo "pro: $(printf '%s' "$j" | grep -oE '"(num_[a-z_]+|attached)": *[a-z0-9]+' | tr -d '"' | sort -u | tr '\n' ' ')"
    else echo "pro_security_status: UNKNOWN ($(unk "$rc"))"; fi
  fi
  return 0
}
f_sysctl(){ sysctl net.ipv4.conf.all.accept_redirects net.ipv4.conf.all.rp_filter net.ipv4.tcp_syncookies kernel.randomize_va_space kernel.dmesg_restrict 2>/dev/null; return 0; }
f_cron(){ for u in $(cut -d: -f1 /etc/passwd); do crontab -l -u "$u" 2>/dev/null | grep -vE '^\s*(#|$)' | mask | sed "s/^/$u: /"; done; cat /etc/crontab /etc/cron.d/* 2>/dev/null | grep -vE '^\s*(#|$)' | mask; return 0; }
f_perms(){ stat -c '%a %U:%G %n' /etc/shadow /etc/passwd /etc/ssh/sshd_config /etc/ssh/sshd_config.d /root/.ssh /root/.ssh/authorized_keys /root/.ssh/id_* 2>/dev/null; return 0; }
f_docker(){
  command -v docker >/dev/null || { echo 'docker not installed'; return 0; }
  docker ps -a --format '{{.Names}}|{{.Image}}|{{.Status}}|{{.Ports}}' | cut -c1-200
  for c in $(docker ps -q); do
    docker inspect "$c" --format '{{.Name}} priv={{.HostConfig.Privileged}} user={{if .Config.User}}{{.Config.User}}{{else}}ROOT{{end}} mem={{.HostConfig.Memory}} ro={{.HostConfig.ReadonlyRootfs}} net={{.HostConfig.NetworkMode}} mounts={{range .Mounts}}{{if eq .Destination "/var/run/docker.sock"}}DOCKER_SOCK {{end}}{{.Source}}({{.Mode}}) {{end}}' | cut -c1-280
    echo "--- env $(docker inspect "$c" --format '{{.Name}}')"; docker inspect "$c" --format '{{range .Config.Env}}{{println .}}{{end}}' | grep -v '^$' | mask
  done
  return 0
}
f_web(){
  command -v nginx >/dev/null && { nginx -v 2>&1; nginx -T 2>/dev/null | grep -E '^\s*(ssl_protocols|server_tokens|autoindex|add_header)' | sed 's/^\s*//' | sort | uniq -c | sort -rn | head -15; }
  for f in /etc/php/*/fpm/php.ini; do [ -f "$f" ] && echo "$f: $(grep -E '^(expose_php|display_errors|allow_url_include|disable_functions)' "$f" | tr '\n' ' ')"; done
  return 0
}
f_data(){
  if command -v docker >/dev/null; then
    for c in $(docker ps --format '{{.Names}}' | grep -iE 'redis|vault|rabbit'); do
      case "$c" in
        *edis*) echo "$c ping-no-auth: $(timeout -k 3 10 docker exec "$c" redis-cli PING 2>&1 | head -1)";;
        *abbit*) echo "$c rabbit-users: $(timeout -k 3 15 docker exec "$c" rabbitmqctl list_users 2>&1 | grep -i guest | head -3)";;
        *) timeout -k 3 10 docker exec "$c" vault status 2>&1 | grep -E 'Initialized|Sealed|Version';;
      esac
    done
  fi
  command -v redis-cli >/dev/null && echo "host redis ping: $(timeout -k 3 5 redis-cli -h 127.0.0.1 PING 2>&1 | head -1)"
  command -v rabbitmqctl >/dev/null && echo "host rabbit guest: $(timeout -k 3 10 rabbitmqctl list_users 2>/dev/null | grep -i guest)"
  return 0
}
f_hogs(){ ps -eo pmem,rss,comm --sort=-pmem | head -6; return 0; }
f_tools(){ for t in auditd aide rkhunter chkrootkit clamscan fail2ban-client; do command -v "$t" >/dev/null && echo "$t: present"; done; return 0; }
f_creds(){
  eval "find / $PRUNE -type f \\( -name '*.pem' -o -name '*.key' -o -name 'id_rsa' -o -name 'id_ed25519' -o -name 'id_ecdsa' -o -name '*.p12' -o -name '*.pfx' \
    -o -name '.git-credentials' -o -name '.pgpass' -o -name '.my.cnf' -o -name '.npmrc' -o -name '.netrc' -o -path '*/.aws/credentials' -o -path '*/.docker/config.json' \\) -print" 2>/dev/null \
  | grep -vE '^/(usr|etc/ssl/certs|etc/ca-certificates)/|/(node_modules|vendor|\.git)/' | while read -r f; do
    echo "--- $(stat -c '%a %U:%G %s' "$f" 2>/dev/null) $f"; head -c 4096 "$f" 2>/dev/null | maskfile; echo
  done
  return 0
}
f_publeaks(){ eval "find /var/www /srv /opt /home $PRUNE \\( -name '.git' -o -name '*.sql' -o -name '*.bak' -o -name '*.zip' -o -name 'phpinfo.php' \\) -print" 2>/dev/null | grep -E '/(public|html|htdocs|www)/' | head -60; return 0; }
export MASK PRUNE
export -f mask maskfile unk f_os f_disk f_users f_sshd f_authkeys f_logins f_listen f_fw f_units f_pkgs f_sysctl f_cron f_perms f_docker f_web f_data f_hogs f_tools f_creds f_publeaks

chk OS f_os required; chk DISK f_disk; chk USERS f_users; chk SSHD f_sshd; chk AUTHORIZED_KEYS f_authkeys
chk SSH_LOGINS f_logins "" 40; chk LISTENING_SOCKETS f_listen required; chk FIREWALL f_fw; chk FAILED_UNITS f_units
chk PACKAGES f_pkgs "" 60; chk SYSCTL f_sysctl; chk CRON f_cron; chk FILE_PERMS f_perms; chk DOCKER f_docker "" 60
chk WEB f_web; chk DATA_SERVICES f_data; chk MEMORY_TOP f_hogs; chk SECURITY_TOOLS f_tools
chk CREDENTIAL_FILES f_creds "" 240; chk PUBLIC_LEAKS f_publeaks "" 120

files=("${ENVS[@]}")
if [ "$DISC" -eq 1 ]; then
  found=$(eval "timeout -k 5 240 find / $PRUNE -type f \\( -name '.env' -o -name '.env.*' \\) -print" 2>/dev/null); rc=$?
  { [ "$rc" -eq 124 ] || [ "$rc" -eq 137 ]; } && { echo 'FAILED, TIMED OUT OR TRUNCATED: .env scan timed out (list below is partial)'; partial=1; }
  while IFS= read -r f; do [ -n "$f" ] && files+=("$f"); done <<< "$found"
fi
echo "===== ENV FILES (${#files[@]}) ====="
[ "${#files[@]}" -eq 0 ] && echo 'none given or discovered'
while IFS= read -r f; do
  [ -z "$f" ] && continue
  echo "--- $(stat -c '%a %U:%G' "$f" 2>/dev/null) $f"
  if ! content=$(timeout 8 cat -- "$f" </dev/null 2>/dev/null); then echo "FAILED OR TIMED OUT reading .env: $f"; partial=1; continue; fi
  printf '%s\n' "$content" | mask | head -"$LIMIT"; echo
done < <(printf '%s\n' "${files[@]}" | sort -u)
if [ "$partial" -eq 0 ]; then echo 'DONE: snapshot only; no security conclusion.'
else echo 'PARTIAL: one or more checks failed, timed out or were truncated.'; exit 3; fi
