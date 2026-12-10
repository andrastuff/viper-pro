#!/usr/bin/env bash
# breach-killchain-sim v1.3.0: replay the documented gajian attacker kill-chain as a
# safe, non-destructive verification. Runs ON the Edge/origin server; probes the
# origin via 127.0.0.1 so results do not depend on Cloudflare. Never prints secrets
# (compares by sha256). Read-only: no file writes, no real payloads, no floods.
#
# Usage: bash killchain_sim.sh [--mode=basic|extended] [--leaked-sha=HEX12] [--ua=STRING] [--target=auto|dg|seva|workin|generic]
# Env overrides: VHOST_DASHBOARD VHOST_API VHOST_API_V2 VHOST_S3 WWW_ROOT AUTH_CONTAINERS PROBE_DELAY
set -u

MODE=basic
LEAKED_SHA=f4b1169dcaf0
UA="CLAUDE-IR-SIM/1.3"
TARGET=auto
for a in "$@"; do
  case "$a" in
    --mode=*)       MODE="${a#*=}";;
    --leaked-sha=*) LEAKED_SHA="${a#*=}";;
    --ua=*)         UA="${a#*=}";;
    --target=*)     TARGET="${a#*=}";;
    *) echo "unknown arg: $a" >&2;;
  esac
done

# Auto-detect target from hostname, running containers, or vhost configs
if [ "$TARGET" = auto ]; then
  if hostname 2>/dev/null | grep -qiE 'gajian|duluin|dg-'; then TARGET=dg
  elif hostname 2>/dev/null | grep -qiE 'seva|fms'; then TARGET=seva
  elif hostname 2>/dev/null | grep -qiE 'workin|win-'; then TARGET=workin
  elif grep -rqlE 'duluin\.com|gajian' /etc/nginx/ /var/www/nginx-proxy-manager/data/nginx/proxy_host/ 2>/dev/null || \
       docker ps --format '{{.Names}}' 2>/dev/null | grep -qiE 'gajian|auth-dg|gateway-dg'; then TARGET=dg
  elif grep -rqlE 'seva\.id|sevaqu\.com|fms' /etc/nginx/ 2>/dev/null; then TARGET=seva
  elif grep -rqlE 'workin\.id' /etc/nginx/ 2>/dev/null; then TARGET=workin
  else TARGET=generic; fi
fi

# tiadakan var yang tak di-set agar set -u tak membunuh skrip
: ${VHOST_DASHBOARD:=dashboard.duluin.com}
: ${VHOST_API:=api-dg.duluin.com}
: ${VHOST_API_V2:=api-dg-v2.duluin.com}
: ${VHOST_S3:=apis3-dg.duluin.com}
: ${WWW_ROOT:=/var/www/dashboard.duluin.com}
: ${AUTH_CONTAINERS:=v2-auth-dg auth-dg}
case "$TARGET" in
  dg)
    if grep -rql 'dev-dashboard\.duluin\.com' /etc/nginx/ /var/www/nginx-proxy-manager/data/nginx/proxy_host/ 2>/dev/null && \
       ! grep -rqlE 'server_name[[:space:]]+dashboard\.duluin\.com' /etc/nginx/ 2>/dev/null; then
      VHOST_DASHBOARD="dev-dashboard.duluin.com"
      VHOST_API="dev-api-dg.duluin.com"
      VHOST_API_V2=""
      VHOST_S3=""
    else
      VHOST_DASHBOARD="dashboard.duluin.com"
      VHOST_API="api-dg.duluin.com"
      VHOST_API_V2="api-dg-v2.duluin.com"
      VHOST_S3="apis3-dg.duluin.com"
    fi
    if [ -d /var/www/dashboard.duluin.com ]; then
      WWW_ROOT="/var/www/dashboard.duluin.com"
    elif [ -d /var/www/dashboardGajian/src ]; then
      WWW_ROOT="/var/www/dashboardGajian/src"
    elif [ -d /var/www/dashboardGajian ]; then
      WWW_ROOT="/var/www/dashboardGajian"
    else
      WWW_ROOT="/var/www/dashboard.duluin.com"
    fi
    AUTH_CONTAINERS="v2-auth-dg auth-dg"
    ;;
  seva)
    VHOST_DASHBOARD="fms.sevaqu.com"
    VHOST_API="api.sevaqu.com"
    VHOST_API_V2="authv2.sevaqu.com"
    VHOST_S3="apis3.sevaqu.com"
    WWW_ROOT="/home/apps/seva_dashboard_v2/src"
    AUTH_CONTAINERS="service_users"
    ;;
  workin)
    VHOST_DASHBOARD="dashboard.workin.id"
    VHOST_API="api.workin.id"
    VHOST_API_V2=""
    VHOST_S3=""
    WWW_ROOT="/var/www/dashboard.workin.id"
    AUTH_CONTAINERS=""
    ;;
  generic) ;;  # pakai default di atas
  *) echo "WARN: target '$TARGET' tak dikenal, pakai default" >&2 ;;
esac

pass=0; open=0; info=0
line(){ printf '%-4s %-44s %s\n' "$1" "$2" "$3"; }
ok(){   pass=$((pass+1)); line "PASS" "$1" "$2"; }
bad(){  open=$((open+1)); line "OPEN" "$1" "$2"; }
note(){ info=$((info+1)); line "INFO" "$1" "$2"; }

# Optional container HTTP origin fallback: nginx_gajian_services (dev) or any NPM container.
NGINX_CONTAINER_IP=""
NPM_CONTAINER=""
if command -v docker >/dev/null 2>&1; then
  NGINX_CONTAINER_IP=$(docker inspect nginx_gajian_services --format '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' 2>/dev/null | awk '{print $1}')
  if [ -z "$NGINX_CONTAINER_IP" ]; then
    NPM_CONTAINER=$(docker ps --format '{{.Names}}' 2>/dev/null | grep -E '^nginx-proxy-manager|^npm-app' | head -1)
    [ -n "$NPM_CONTAINER" ] && NGINX_CONTAINER_IP=$(docker inspect "$NPM_CONTAINER" --format '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' 2>/dev/null | awk '{print $1}')
  fi
fi
# Verify the preset vhost actually exists on this server (NPM /data/nginx/proxy_host).
# Wrong preset = every probe 000 = fake verdicts (proven on Seva 2026-12-09: seva.id vs sevaqu.com).
if [ -n "$NPM_CONTAINER" ]; then
  if ! docker exec "$NPM_CONTAINER" sh -c "grep -q \"$VHOST_DASHBOARD\" /data/nginx/proxy_host/*.conf" 2>/dev/null; then
    note "preset vhost tidak ada di NPM" "$VHOST_DASHBOARD tidak ditemukan - hasil HTTP bisa 000 palsu; set VHOST_* via env"
  fi
fi

# Check once whether a vhost is reachable over HTTPS:443 with TLS SNI (--resolve).
# Prevents confusing unreachable TLS (000) with real nginx connection-close (444).
vhost_reachable(){ # $1 host
  local host="$1" base_rc
  base_rc=$(curl -ks -o /dev/null -w '%{http_code}' --max-time 6 -A "$UA" --resolve "${host}:443:127.0.0.1" "https://${host}/" 2>/dev/null)
  base_rc="${base_rc: -3}"
  if [ -n "$base_rc" ] && [ "$base_rc" != "000" ]; then
    return 0
  fi
  if [ -n "$NGINX_CONTAINER_IP" ]; then
    base_rc=$(curl -s -o /dev/null -w '%{http_code}' --max-time 6 -A "$UA" -H "Host: $host" "http://${NGINX_CONTAINER_IP}/" 2>/dev/null)
    base_rc="${base_rc: -3}"
    [ -n "$base_rc" ] && [ "$base_rc" != "000" ] && return 0
  fi
  return 1
}

# HTTP code of one request to the local origin for a given vhost.
# Sends real TLS SNI via --resolve to 127.0.0.1:443 (works for both host Nginx & NPM);
# falls back to container HTTP only if 127.0.0.1:443 drops TLS.
code(){ # $1 host  $2 path  [extra curl args...]
  local host="$1" path="$2"; shift 2
  local c
  c=$(curl -ks -o /dev/null -w '%{http_code}' --max-time 8 -A "$UA" --resolve "${host}:443:127.0.0.1" "$@" "https://${host}${path}" 2>/dev/null)
  [ -z "$c" ] && c=000
  c="${c: -3}"
  if [ "$c" = "000" ] && [ -n "$NGINX_CONTAINER_IP" ] && ! vhost_reachable "$host"; then
    c=$(curl -s -o /dev/null -w '%{http_code}' --max-time 8 -A "$UA" -H "Host: $host" "$@" "http://${NGINX_CONTAINER_IP}${path}" 2>/dev/null)
    [ -z "$c" ] && c=000
    c="${c: -3}"
  fi
  sleep "${PROBE_DELAY:-0.15}"
  echo "$c"
}
blocked(){ case "$1" in 000|403|404|444|405|429) return 0;; *) return 1;; esac; }
# Variant for probes where 000 on an unreachable vhost must NOT pass silently.
blocked_live(){
  local host="$1" r="$2"
  if [ "$r" = "000" ] && ! vhost_reachable "$host"; then
    return 1
  fi
  blocked "$r"
}

echo "=================================================================="
echo " BREACH KILL-CHAIN SIM v1.3.0   mode=$MODE   ua=$UA   $(date '+%F %T %Z')"
echo " (origin via 127.0.0.1; non-destructive; secrets compared by sha256)"
echo "=================================================================="

# --- Stage 1: leaked APP_KEY still live in a running service -----------------
echo; echo "[1] Leaked APP_KEY reuse (leaked sha prefix = $LEAKED_SHA)"
hit=""
# 1a - docker containers
if command -v docker >/dev/null 2>&1; then
  for c in $(docker ps --format '{{.Names}}' 2>/dev/null); do
    k=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$c" 2>/dev/null | sed -n 's/^APP_KEY=//p' | head -1)
    [ -z "$k" ] && continue
    s=$(printf %s "$k" | sha256sum | cut -c1-12)
    [ "$s" = "$LEAKED_SHA" ] && hit="$hit docker:$c"
  done
fi
# 1b - host-native processes (php-fpm, artisan, node) via /proc/*/environ
hostkeys=0
if [ -d /proc ]; then
  for pid in $(pgrep -f 'artisan|php-fpm|node' 2>/dev/null | head -40); do
    k=$(tr '\0' '\n' < /proc/$pid/environ 2>/dev/null | sed -n 's/^APP_KEY=//p' | head -1)
    [ -z "$k" ] && continue
    hostkeys=$((hostkeys+1))
    s=$(printf %s "$k" | sha256sum | cut -c1-12)
    [ "$s" = "$LEAKED_SHA" ] && hit="$hit host:pid$pid"
  done
fi
if [ -n "$hit" ]; then bad "service masih pakai APP_KEY bocor" "=>$hit"; elif [ $hostkeys -gt 0 ]; then note "APP_KEY hidup di $hostkeys proses host (sha bukan bocor)" ""; else ok "tidak ada service pakai APP_KEY bocor" ""; fi

# --- Stage 2: IDOR payments/get-info ----------------------------------------
echo; echo "[2] IDOR payments/get-info"
for h in $VHOST_API $VHOST_API_V2; do
  [ -z "$h" ] && continue
  r=$(code "$h" "/api/v1/payments/get-info?id=1")
  if [ "$r" = 404 ]; then ok "get-info $h" "$r"
  elif [ "$r" = 401 ] || [ "$r" = 403 ]; then note "get-info $h" "$r (route legacy masih ada, auth aktif - hapus bila tak dipakai)"
  elif [ "$r" = 000 ] && ! vhost_reachable "$h"; then note "get-info $h" "000 (vhost tidak reachable - bukan verdict)"
  else bad "get-info $h (harap 404/401/403)" "$r"; fi
done

# --- Stage 3: MinIO anonymous ------------------------------------------------
echo; echo "[3] MinIO anonim"
if [ -n "$VHOST_S3" ]; then
r=$(code "$VHOST_S3" "/gajian?list-type=2&max-keys=5"); blocked_live "$VHOST_S3" "$r" && ok "list-type=2" "$r" || bad "list bucket anonim (harap 403)" "$r"
r=$(code "$VHOST_S3" "/minio/admin/v3/info");          blocked_live "$VHOST_S3" "$r" && ok "/minio/admin" "$r" || bad "admin API (harap blok)" "$r"
r=$(code "$VHOST_S3" "/gajian/killchain-sim-probe.txt"); blocked_live "$VHOST_S3" "$r" && ok "baca file anonim" "$r" || note "baca file anonim (opsi B?)" "$r"
else note "MinIO" "vhost S3 tidak dikonfigurasi untuk target $TARGET"; fi

# --- Stage 4: attacker webshells --------------------------------------------
echo; echo "[4] Webshell penyerang"
for p in /0977e30b.php /artx6c5mxtba.php /health_check_9f4c2.php; do
  r=$(code "$VHOST_DASHBOARD" "$p"); blocked_live "$VHOST_DASHBOARD" "$r" && ok "webshell $p" "$r" || bad "webshell $p (harap blok)" "$r"
done

# --- Stage 5: _ignition ------------------------------------------------------
echo; echo "[5] _ignition RCE"
r=$(code "$VHOST_DASHBOARD" "/_ignition/execute-solution" -X POST); blocked_live "$VHOST_DASHBOARD" "$r" && ok "_ignition/execute-solution" "$r" || bad "_ignition (harap blok)" "$r"

# --- Stage 6: cookie-deserialization RCE preconditions ----------------------
echo; echo "[6] RCE deserialisasi cookie (prasyarat)"
if [ -f "$WWW_ROOT/.env" ]; then
  drv=$(sed -n 's/^SESSION_DRIVER=//p' "$WWW_ROOT/.env" | head -1)
  if [ "$drv" = cookie ]; then
    bad "SESSION_DRIVER" "cookie (RENTAN)"
  elif [ -n "$drv" ]; then
    ok "SESSION_DRIVER" "$drv (bukan cookie)"
  else
    note "SESSION_DRIVER" "? (tidak ditemukan di $WWW_ROOT/.env)"
  fi
else
  note "SESSION_DRIVER" "? ($WWW_ROOT/.env tidak ditemukan)"
fi
df=0
if ls /etc/php/*/fpm/pool.d/*.conf >/dev/null 2>&1; then
  df=$(grep -rhE 'php_admin_value\[disable_functions\]' /etc/php/*/fpm/pool.d/ 2>/dev/null | grep -c 'system' || true)
fi
if [ "${df:-0}" -eq 0 ] && command -v docker >/dev/null 2>&1; then
  for phpc in localhost.dashboard.gajian dashboard; do
    if docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "$phpc"; then
      df=$(docker exec "$phpc" php -r 'echo ini_get("disable_functions");' 2>/dev/null | grep -c 'system' || true)
      break
    fi
  done
fi
if [ "${df:-0}" -ge 1 ]; then ok "disable_functions FPM" "system dimatikan"
elif ls /etc/php/*/fpm/pool.d/*.conf >/dev/null 2>&1 || { command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -qx 'localhost.dashboard.gajian'; }; then
  bad "disable_functions FPM" "system TIDAK dimatikan"
else
  note "disable_functions FPM" "tidak ada PHP-FPM/kontainer PHP terdeteksi (stack non-PHP; tidak relevan)"
fi
r=$(code "$VHOST_DASHBOARD" "/" --cookie "laravel_session=KILLCHAIN_SIM_INVALID")
if [ "$r" = "000" ] && ! vhost_reachable "$VHOST_DASHBOARD"; then
  note "cookie palsu" "000 (origin $VHOST_DASHBOARD tidak merespons)"
elif [ "$r" = 500 ]; then
  bad "cookie palsu memicu 500" "$r (cek exec)"
else
  ok "cookie palsu diabaikan" "$r"
fi

# --- Stage 7: unauth upload --------------------------------------------------
echo; echo "[7] Upload tanpa auth"
r=$(code "$VHOST_API" "/api/v1/employees/account/identity_upload" -X POST)
case "$r" in 401|403) ok "identity_upload unauth" "$r";; *) bad "identity_upload unauth (harap 401/403)" "$r";; esac

# --- Stage 8: origin exposure ------------------------------------------------
echo; echo "[8] Origin terbuka langsung (bypass Cloudflare)"
# DOCKER-USER is authoritative for published container ports (docker bypasses ufw).
du_rules=$(iptables -S DOCKER-USER 2>/dev/null || true)
du_drop=$(printf '%s\n' "$du_rules" | grep -cE '^-A DOCKER-USER .* -j (DROP|REJECT)' || true)
du_cf=$(printf '%s\n' "$du_rules" | grep -cE '173\.245\.|103\.21\.|162\.158\.' || true)
if [ "${du_drop:-0}" -ge 1 ] && [ "${du_cf:-0}" -ge 1 ]; then
  ok "origin 80/443" "DOCKER-USER: whitelist Cloudflare + DROP/REJECT final (ufw ALLOW Anywhere tidak relevan utk port docker)"
elif [ "${du_drop:-0}" -ge 1 ]; then
  ok "origin 80/443" "DOCKER-USER punya DROP/REJECT (verifikasi allowlist)"
elif ! command -v ufw >/dev/null 2>&1; then
  bad "ufw/iptables 80/443" "ufw tidak ada & DOCKER-USER tanpa DROP/REJECT (origin terbuka)"
elif ! ufw status 2>/dev/null | grep -q '^Status: active'; then
  bad "ufw 80/443" "ufw inactive & DOCKER-USER tanpa DROP (origin terbuka bila SG mengizinkan)"
elif ufw status 2>/dev/null | grep -qE '^(80|443)(/tcp)?[[:space:]]+ALLOW[[:space:]]+Anywhere'; then
  bad "ufw 80/443" "ALLOW Anywhere + DOCKER-USER tanpa DROP (origin bisa dipukul langsung)"
else
  ok "ufw 80/443" "aktif dan tidak terbuka ke Anywhere"
fi

# --- Stage 9: ssh root posture (sshd -T, not grep|tail) -----------------------
echo; echo "[9] SSH root"
prl=$(sshd -T 2>/dev/null | sed -n 's/^permitrootlogin //p')
pwa=$(sshd -T 2>/dev/null | sed -n 's/^passwordauthentication //p')
[ "$pwa" = no ] && ok "PasswordAuthentication" "no" || bad "PasswordAuthentication" "${pwa:-?}"
case "$prl" in no) ok "PermitRootLogin" "no";; prohibit-password|without-password) note "PermitRootLogin" "$prl (root key dari host/IP terotorisasi masih bisa)";; *) bad "PermitRootLogin" "${prl:-?}";; esac

# --- Stage 10: host hygiene / persistence surface ---------------------------
echo; echo "[10] Host hygiene (yang dipakai penyerang kembali)"
badenv=$(find /var/www -maxdepth 3 -name .env -perm -004 2>/dev/null | head -20 | tr '\n' ' ')
[ -n "$badenv" ] && bad ".env world-readable (644)" "=>$(echo $badenv | wc -w) file" || ok ".env tidak world-readable" ""
exposed=$(ss -lntH 2>/dev/null | awk '{print $4}' | grep -vE '127\.0\.|\[::1\]' | sed -E 's/.*:([0-9]+)$/\1/' | sort -u | grep -vxE '22|80|443' | tr '\n' ' ')
if [ -n "$exposed" ]; then
  note "port non-loopback: $exposed" "pastikan DROP di DOCKER-USER/SG"
else ok "tidak ada port non-loopback selain 22/80/443" ""; fi
htmp=$(find /tmp /dev/shm /var/tmp -maxdepth 2 -name '*.php' 2>/dev/null | tr '\n' ' ')
[ -n "$htmp" ] && note ".php di tmp/shm (bukan webroot)" "$htmp" || ok "tidak ada .php di tmp/shm" ""
suid=$(timeout 30 find /tmp /dev/shm /var/tmp /home /opt /root /var/www /usr/local -xdev -perm -4000 -type f 2>/dev/null | tr '\n' ' ')
[ -n "$suid" ] && bad "setuid di luar standar" "$suid" || ok "tidak ada setuid aneh" ""
[ -s /etc/ld.so.preload ] && bad "ld.so.preload terisi" "$(cat /etc/ld.so.preload)" || ok "ld.so.preload kosong" ""
nk=$(cat /root/.ssh/authorized_keys /home/*/.ssh/authorized_keys 2>/dev/null | grep -c '^ssh\|^ecdsa')
note "total authorized_keys" "$nk (cek tiap fingerprint vs daftar tim)"

# --- Stage 11: worker UID - the privesc primitive ----------------------------
echo; echo "[11] Worker / scheduler jalan sebagai root?"
worker_root=0
sample_pids=""
for p in $(pgrep -f 'artisan (horizon|queue:work|schedule)' 2>/dev/null); do
  u=$(ps -o user= -p "$p" 2>/dev/null)
  if [ "$u" = root ]; then
    worker_root=$((worker_root+1))
    if [ -z "$sample_pids" ]; then
      sample_pids="$p"
    elif [ "$worker_root" -le 4 ]; then
      sample_pids="$sample_pids,$p"
    fi
  fi
done
if [ $worker_root -gt 0 ]; then
  bad "artisan worker jalan sbg root ($worker_root proses)" "pid=$sample_pids - sama persis primitif privesc insiden"
else
  ok "tidak ada artisan worker sbg root" "www-data saja"
fi
sup_root=$(grep -rlhE '^user=root' /etc/supervisor/conf.d/ 2>/dev/null | tr '\n' ' ')
if [ -n "$sup_root" ]; then
  note "supervisor User=root" "$sup_root - ini mekanisme yang membuat worker root. Perlu diubah ke www-data."
fi

# --- Extended red-team -------------------------------------------------------
if [ "$MODE" = extended ]; then
  echo; echo "================= EXTENDED (red-team) ================="
  echo "[E1] /api/meta enumerasi tanpa auth"
  for q in "/api/meta/companies?employee_id_card=KILLCHAINSIMPROBE" "/api/meta/companies"; do
    r=$(code "$VHOST_API" "$q")
    case "$r" in 200) note "meta $q" "$r (data tanpa auth? cek isi)";; 401|403|404) ok "meta $q" "$r";; *) note "meta $q" "$r";; esac
  done
  echo "[E2] files/open?ref= (arbitrary fetch / SSRF)"
  r=$(code "$VHOST_API" "/api/v1/partner/files/open?format=json&ref=http://169.254.169.254/latest/meta-data/")
  case "$r" in 200) bad "files/open ref=metadata" "$r (SSRF?)";; 400|401|403|404|422) ok "files/open ref=metadata" "$r";; *) note "files/open ref=metadata" "$r";; esac
  r=$(code "$VHOST_API" "/api/v1/partner/files/open?format=json&ref=https://example.com/")
  case "$r" in 200|302) bad "files/open ref=offsite" "$r (arbitrary fetch)";; *) ok "files/open ref=offsite" "$r";; esac
  echo "[E3] Secret bocor lain masih live (sha vs known-leaked di argumen --leaked-sha)"
  note "lihat stage [1] dan [E6]" "extend dengan JWT/DB/Redis sha bila daftar known-leaked tersedia"

  echo "[E4] APP_KEY bocor = bisa menempa ciphertext yang diterima server?"
  # Pakai cryptoHelper & APP_KEY milik service auth sendiri. String benign, kunci tidak dicetak.
  # v1.3.0: heredoc langsung ke stdin node - tanpa menulis file temp (fully read-only).
  AUTHC=""
  for c in $AUTH_CONTAINERS; do docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "$c" && AUTHC="$c" && break; done
  if [ -n "$AUTHC" ]; then
    fo=$(docker exec -i "$AUTHC" node - 2>/dev/null <<'JS'
const crypto=require("crypto");
let C=null; for(const p of ["./utils/cryptoHelper","/app/src/utils/cryptoHelper","./src/utils/cryptoHelper","./dist/utils/cryptoHelper"]){try{C=require(p);break}catch(e){}}
if(!C){console.log("NOFIND");process.exit(0);}
const key=C.getEncryptionKey();
const plain="KILLCHAIN-FORGE-"+Date.now();
const iv=crypto.randomBytes(16);
const cipher=crypto.createCipheriv("aes-256-cbc",key,iv);
let value=cipher.update(plain,"utf8","base64"); value+=cipher.final("base64");
const ivB64=iv.toString("base64");
const forgedDot=Buffer.from(JSON.stringify({iv:ivB64,value,mac:crypto.createHmac("sha256",key).update(ivB64+"."+value).digest("hex")})).toString("base64");
let accepted=false; try{accepted=C.decryptString(forgedDot)===plain}catch(e){}
if(!accepted){try{const f2=C.encryptString(plain);accepted=C.decryptStringV2(f2)===plain;}catch(e){}}
console.log("KEYSHA="+crypto.createHash("sha256").update(process.env.APP_KEY||"").digest("hex").slice(0,12));
console.log("ACCEPTED="+accepted);
JS
)
    ksha=$(echo "$fo" | sed -n 's/KEYSHA=//p'); acc=$(echo "$fo" | sed -n 's/ACCEPTED=//p')
    if [ "$acc" = true ] && [ "$ksha" = "$LEAKED_SHA" ]; then bad "forgery APP_KEY bocor diterima server" "$AUTHC key=$ksha"
    elif [ "$acc" = true ]; then note "forgery diterima (kunci $ksha, bukan bocor)" "$AUTHC"
    else ok "forgery ditolak / kunci sudah dirotasi" "$AUTHC key=$ksha"; fi
  else note "container auth tidak jalan" "lewati E4"; fi

  echo "[E5] .env bisa dibaca user non-root (nobody)?"
  nob=""; for e in $(find /var/www /home/apps -maxdepth 4 -name .env 2>/dev/null); do sudo -u nobody test -r "$e" 2>/dev/null && nob="$nob $(basename $(dirname "$e"))"; done
  [ -n "$nob" ] && bad ".env terbaca user nobody" "=>$(echo $nob | wc -w) file (pijakan apa pun = semua rahasia)" || ok ".env tidak terbaca nobody" ""

  echo "[E6] Kredensial lemah / dipakai ulang antar service (sha-only, nilai tidak dicetak)"
  weak=""; reuse_out=""
  if command -v docker >/dev/null 2>&1; then
    reuse_out=$(for c in $(docker ps --format '{{.Names}}' 2>/dev/null); do
      docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$c" 2>/dev/null | \
      grep -E '^(APP_KEY|JWT_SECRET|.*_SECRET|.*_PASSWORD|.*_API_KEY|.*_TOKEN|MINIO_SECRET|RABBITMQ_DEFAULT_PASS)=' | \
      while IFS='=' read -r k v; do
        [ -z "$v" ] && continue
        case "$k" in *EXPIRATION*|*EXPIRES*|*_TTL*|*_USER|*_HOST|*_URL|*_PATH|*_DRIVER|*_MAILER|*_INTERVAL*|*_TIMEOUT*|*_ENABLED|*_REGISTER*|*_TAGS|*_KWH*|*_PORT|*_NAME|*_ENV|*_DIR|*_DB|*_EMBEDDED*) continue;; esac
        sha=$(printf %s "$v" | sha256sum | cut -c1-12)
        echo "$sha $k $c ${#v}"
      done
    done)
    weak=$(printf '%s\n' "$reuse_out" | awk '$4<16 {if (!seen[$2]++) print $2"("$4"char)"}' | head -6 | tr '\n' ' ')
    shared=$(printf '%s\n' "$reuse_out" | awk '{cnt[$1]++; who[$1]=who[$1]" "$3; key[$1]=$2} END {for (s in cnt) if (cnt[s]>=3) print key[s]"x"cnt[s]}' | sort -u | head -6 | tr '\n' ' ')
    [ -n "$weak" ] && bad "secret pendek (<16 char)" "$weak" || ok "tidak ada secret pendek di env container" ""
    [ -n "$shared" ] && bad "secret dipakai ulang >=3 service" "$shared (satu bocor = semua; rotasi + Vault)" || ok "tidak ada reuse secret lintas >=3 service" ""
  else note "E6" "docker tidak ada"; fi

  echo "[E7] Container berjalan sebagai root?"
  rc=0; rnames=""
  if command -v docker >/dev/null 2>&1; then
    for c in $(docker ps --format '{{.Names}}' 2>/dev/null); do
      u=$(docker inspect -f '{{.Config.User}}' "$c" 2>/dev/null)
      if [ -z "$u" ] || [ "$u" = root ] || [ "$u" = 0 ]; then rc=$((rc+1)); [ $rc -le 6 ] && rnames="$rnames $c"; fi
    done
    if [ $rc -gt 0 ]; then bad "container root ($rc)" "$rnames ... (RCE service = root container; set user non-root)"; else ok "semua container non-root" ""; fi
  else note "E7" "docker tidak ada"; fi

  echo "[E8] Backup .env & secret lama tertinggal"
  baks=$(find /home/apps /var/www /opt /srv -maxdepth 4 \( -name '.env.bak*' -o -name '.env.old*' -o -name '.env.save*' -o -name '.env.*~' -o -name '.env.backup*' \) -type f 2>/dev/null | head -8 | tr '\n' ' ')
  [ -n "$baks" ] && bad "backup .env tertinggal" "$baks (hapus setelah rotasi)" || ok "tidak ada backup .env tertinggal" ""

  echo "[E9] .env asli ter-track di git (vektor insiden awal)"
  ghit=""
  if command -v git >/dev/null 2>&1; then
    for d in /home/apps/*/ /var/www/*/; do
      [ -d "$d/.git" ] || continue
      t=$(git -C "$d" ls-files 2>/dev/null | grep -E '(^|/)\.env(\..*)?$' | grep -vE '\.(example|sample|template|dist)$' | head -2 | tr '\n' ' ')
      [ -n "$t" ] && ghit="$ghit $d:$t"
    done
  fi
  [ -n "$ghit" ] && bad ".env asli ter-track git" "$ghit" || ok "tidak ada .env asli ter-track git" "(.env.example placeholder aman)"

  echo "[E10] Port manajemen terekspos via IP publik?"
  pubip=$(curl -s --max-time 5 https://api.ipify.org 2>/dev/null)
  if [ -z "$pubip" ]; then pubip=$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.*src \([0-9.]*\).*/\1/p' | head -1); fi
  if [ -n "$pubip" ]; then
    mopen=""
    for p in 81 8000 9443 9000 15672 3000 8080; do
      ss -lntH 2>/dev/null | awk '{print $4}' | grep -qE ":$p\$" || continue
      mc=$(curl -ks -o /dev/null -w '%{http_code}' --max-time 5 -A "$UA" "http://${pubip}:${p}/" 2>/dev/null); mc="${mc: -3}"
      case "$mc" in 000) ;; *) mopen="$mopen $p($mc)";; esac
      sleep 0.2
    done
    [ -n "$mopen" ] && bad "port mgmt reachable via $pubip" "$mopen (hairpin; konfirmasi dari luar)" || ok "port mgmt tidak reachable via IP publik" "$pubip (hairpin test; konfirmasi dari internet)"
  else note "E10" "IP publik tidak terdeteksi"; fi
fi

echo; echo "=================================================================="
printf " HASIL: %d PASS (terblokir) - %d OPEN (celah) - %d INFO\n" "$pass" "$open" "$info"
echo "=================================================================="
[ "$open" -eq 0 ] && exit 0 || exit 1
