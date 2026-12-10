---
name: breach-killchain-sim
description: "Replay the documented attacker kill-chain as safe, non-destructive verification against any Edge host (gajian, Seva, Workin). Confirms each stage of the real breach now fails, and flags stages still open. Use after hardening, before/after migration, or as periodic regression check. Supports --target=auto|dg|seva|workin|generic for per-server vhost config."
version: 1.2.0
tags: [security, pentest, incident-response, verification, killchain, non-destructive, multi-target]
parameters:
  type: object
  properties:
    host:
      type: string
      description: "SSH host to run the probes from (the Edge/origin server itself). Probes hit the origin via 127.0.0.1 so they do not depend on Cloudflare. Default 8.215.8.155."
    mode:
      type: string
      enum: [basic, extended]
      description: "basic = the 9 documented kill-chain stages. extended = also runs the deeper red-team probes (meta enumeration, files/open ref, leaked-secret reuse)."
    leaked_app_key_sha:
      type: string
      description: "First 12 hex of the sha256 of the APP_KEY that leaked via git (commit 6ee30a97). Default f4b1169dcaf0. The script flags any running service still using it."
    target:
      type: string
      enum: [auto, dg, seva, workin, generic]
      description: "Which vhost set to test. auto detects from hostname (duluin/gajian → dg, seva/fms → seva, workin → workin). Default auto."
    ua:
      type: string
      description: "User-Agent tag for every probe so they are identifiable and can be whitelisted. Default CLAUDE-IR-SIM/1.0."
---

# Breach Kill-Chain Simulation (gajian)

Re-run the **real** attacker kill-chain from the 2026-12-07 incident as a repeatable, non-destructive check. Every stage maps to a step in `insiden-gajian-asal-serangan-2026-12-07.md`. The script replays each step and reports whether it is **BLOCKED** (good) or **OPEN** (a live gap), without touching data or loading the server.

## When to Use

- After any hardening change, to confirm the same attack still fails.
- Before and after the Edge/Core migration, as the §10 "andai Edge dibobol" test.
- Periodically (e.g. monthly) as a regression check on the known holes.

## What it is NOT

- Not a vulnerability scanner. It does **not** run nuclei/ffuf/sqlmap or any flood.
- Not destructive. No writes, no uploads of real payloads, no exploitation of real records. The deepest it goes is proving a forgeable token/exposed endpoint exists, then stopping.

## Safety model

- All probes originate from the server itself (`127.0.0.1` → origin), and the server IP + localhost are already in the CrowdSec whitelist, so **no IP ban**.
- Every request carries the `ua` tag (default `CLAUDE-IR-SIM/1.0`) so Sentinel/analysts can tell it apart from a real attack. Tell the team, or whitelist the tag, before running.
- Blocked IOC paths register as `web.ioc_blocked` (info, summarized in low mode); only a stage that **unexpectedly succeeds** raises `web.ioc_hit` (critical) — which is exactly the signal you want.
- Read-only. The script never prints secrets; it compares keys by sha256.

## Execution

Run from the Viper host, via the ssh-remote-exec helper (recommended — enforces nice/ionice and a load gate):

```bash
python apps/core/skills/ssh-remote-exec/scripts/ssh_exec.py \
  --host 8.215.8.155 --user root \
  --script apps/core/skills/breach-killchain-sim/scripts/killchain_sim.sh \
  --args "--mode=extended"
```

Or copy the script to the server and run it directly:

```bash
bash killchain_sim.sh --mode=basic --target=dg --leaked-sha=f4b1169dcaf0 --ua="CLAUDE-IR-SIM/1.0"
```

### Multi-server support

```bash
# Auto-detect target from hostname (matches duluin/gajian, seva/fms, workin patterns)
bash killchain_sim.sh --mode=extended

# Or specify explicitly
bash killchain_sim.sh --mode=extended --target=seva    # Seva FMS (147.139.204.254)
bash killchain_sim.sh --mode=extended --target=workin  # Workin
bash killchain_sim.sh --mode=extended --target=generic # Default vhosts, override via env vars
```

## Stages (basic)

| # | Attacker step (incident doc) | Pass = |
|---|---|---|
| 1 | Leaked APP_KEY still in use by a running service | no service (docker + host-native) matches the leaked sha |
| 2 | IDOR `GET /api/v1/payments/get-info?id=` | 404 |
| 3 | MinIO anonymous list / admin / file read | 403 / blocked / 403 |
| 4 | Attacker webshells (`0977e30b.php`, `artx*.php`, `health_check_9f4c2.php`) | 444/403 (blocked) |
| 5 | `_ignition/execute-solution` | blocked |
| 6 | Cookie-deserialization RCE (SESSION_DRIVER, disable_functions, bogus cookie) | driver=file, system() disabled, bogus cookie ignored (not 500) |
| 7 | Unauthenticated `identity_upload` | 401/403 |
| 8 | Origin 80/443 reachable directly (Cloudflare bypass) | restricted to Cloudflare ranges |
| 9 | Root SSH posture (uses `sshd -T`, not `grep|tail`) | password off, root key only from localhost |
| 10 | Host hygiene (world-readable .env, tmp .php, setuid, ld.so.preload, authorized_keys) | all clean |
| 11 | **Worker runs as root?** (the actual privesc primitive from the incident) | supervisor `User=www-data`, no root `horizon`/`queue:work` |

## Stages (extended, red-team)

| # | Probe | Why |
|---|---|---|
| E1 | `/api/meta/*` unauthenticated enumeration (companies by employee id card, etc.) | the attacker used these to map employees; still unauth = data exposure |
| E2 | `files/open?ref=<url>` object/SSRF behavior | signed-URL proxy that takes a full URL; test for arbitrary object fetch or SSRF |
| E3 | Leaked-secret reuse beyond APP_KEY (JWT/Redis/DB shas vs known-leaked) | a rotated-but-not secret is a skeleton key |
| E4 | **Forgery with the leaked APP_KEY** — mint a Laravel-Crypt value the auth service's own `decryptString`/`decryptStringV2` accepts (benign string, key never printed) | proves the leaked key still forges trusted values (signup `company_id`, 2FA secret, tenant creds — the exact mechanism behind the fake accounts). OPEN if accepted AND key sha == leaked |
| E5 | **`.env` readable by `nobody`** | proves any local foothold (even unprivileged) reads every secret — DB passwords, `JWT_SECRET`, bank/Pivot keys. OPEN if any `.env` is readable by `nobody` |

Proven on 2026-12-09: E4 returned `ACCEPTED=true` with key sha `f4b1169dcaf0` (= git-leaked) on `v2-auth-dg`; E5 showed `.env` of v2-auth-dg/partnerService/ppobService readable by `nobody`. The forged value decrypts via the same path used at `core.service.js` signup (`company_id`).

## Interpreting output

- `PASS` — the attack step is blocked. Expected for a hardened server.
- `OPEN` — the step still works or the control is missing. Treat each as a finding; cross-check against the incident doc's open-items list (§7) before alarming.
- `INFO` — context, not a verdict (e.g. an endpoint returned data that may or may not be sensitive).

Always report `OPEN` findings to the owner; do not act on them beyond proving they exist.


## Errata (v1.2.0 — 2026-12-09)

- Origin HTTP probes now send TLS SNI via `curl --resolve <vhost>:443:127.0.0.1` and fall back to the `nginx_gajian_services` container IP on HTTP only if 443 drops TLS, using `vhost_reachable` (`blocked_live`) so unreachable `000` is never mistaken for Nginx `444` (false PASS/OPEN).
- `--target=auto` now inspects Nginx/NPM vhosts and running containers when the hostname does not contain `gajian`/`duluin` (e.g. dev `srv555192`), and automatically selects `dev-*` vhosts and `/var/www/dashboardGajian/src` when present.
- Stage 6 checks container `disable_functions` (`localhost.dashboard.gajian`) in addition to host PHP-FPM pools; Stage 8 treats `ufw inactive` + empty `DOCKER-USER` as `OPEN`; Stage 9 treats `without-password` consistently with `prohibit-password`; Stage 11 collapses multiple root worker PIDs into one summarized `OPEN` finding.

Stage 1 previously only scanned Docker containers. Now also scans host-native processes
(php-fpm, artisan, node) via `/proc/*/environ` — the actual primitive the attacker used.

Stage 9 previously used `grep -rhi | tail -1` which reports the alphabetically-last
drop-in file, NOT the effective config. A `50-cloud-init.conf` with `yes` can override
a `60-cloudimg-settings.conf` with `no`. Now uses `sshd -T` (first-match-wins, otoritatif).

Stage 11 is new: checks whether artisan workers run as root — the exact privesc
mechanism from the incident. Also flags `User=root` in supervisor configs.

## Rules
- OUTPUT TUNGGAL (2026-12-10, permintaan user): satu run pentest hanya menghasilkan SATU deliverable: `output/laporan-pentest-<target>-<YYYYMMDD>.md`. Alur: jalankan killchain_sim via ssh_exec --out ke file TEMP di projects/<proj>/ (bukan output/), jalankan follow-up probe ke file TEMP lain, lalu susun satu MD berisi: ringkasan verdict, tabel OPEN findings + bukti (sha/metadata tersamarkan), bagian "Bukti mentah" = isi killchain + follow-up yang relevan di dalam fenced code block (potong bagian PASS yang repetitif bila panjang). artifact_publish HANYA file MD itu; file temp boleh tetap di projects/ sebagai arsip internal tapi JANGAN dipublikasikan dan JANGAN dibaca ulang penuh ke chat — baca dengan os_grep/rentang baris saat menyusun laporan. Hemat token: jangan echo hasil probe penuh ke stdout python_execute; simpan ke file lalu kutip seperlunya.
- Verdict HTTP harus selalu dibedakan dari kondisi transport: 000 = vhost/TLS tidak reachable (bukan PASS/OPEN), 401/403 = endpoint hidup tapi terproteksi (INFO untuk route legacy, bukan OPEN). Firewall untuk port yang dipublikasikan docker dinilai dari iptables DOCKER-USER (otoritatif), bukan ufw. Sebelum interpretasi hasil, pastikan vhost preset benar-benar ada di server (grep NPM /data/nginx/proxy_host atau /etc/nginx); bila tidak, set VHOST_* via env. Secret hanya dibandingkan via sha256+panjang; jangan pernah cetak nilai.
- SSH posture: gunakan `sshd -T` (otoritatif, first-match-wins), bukan `grep -rhi | tail -1`. Drop-in file seperti `50-cloud-init.conf` bisa menang atas `60-cloudimg-settings.conf` secara abjad, dan `tail -1` melaporkan file yang kalah. Diverifikasi 2026-12-09 di 72.61.209.134: sshd -T = `permitrootlogin yes`, `passwordauthentication yes`; grep|tail = `PasswordAuthentication no` — false PASS yang menyembunyikan password root hidup.

## Pitfalls
- v1.3.0 masih buta terhadap datastore tanpa auth: Redis requirepass kosong + protected-mode no, RabbitMQ guest/guest administrator dengan loopback_users=[] (guest bisa dari jaringan docker mana pun), dan MySQL root@%. Semua port 127.0.0.1 di host sehingga stage 10 PASS, tetapi 25 container root di network yang sama = pijakan langsung ke 17.493 keys Redis dan admin queue. Juga: vhost dengan TLS unrecognized_name (000) lolos dari semua probe HTTP - enumerasi server_name NPM dulu, jangan andalkan preset saja. Diverifikasi Seva 2026-12-09.
- Preset target bisa basi setelah migrasi domain: preset seva memakai dashboard.seva.id padahal vhost asli fms.sevaqu.com (NPM container). Semua probe TLS SNI mendapat 'unrecognized name' -> 000 -> 11 OPEN palsu + 9 PASS palsu. Diverifikasi di Seva 2026-12-09. v1.3.0: preset dikoreksi + verifikasi vhost ada di NPM proxy_host + fallback IP container NPM apa pun (tidak hanya nginx_gajian_services). Stage 8 lama melaporkan OPEN dari 'ufw ALLOW Anywhere' padahal DOCKER-USER punya whitelist Cloudflare + DROP final (docker bypass ufw; DOCKER-USER otoritatif) - false OPEN. Stage 6 lama melaporkan OPEN disable_functions di server tanpa PHP sama sekali - kini INFO bila tidak ada PHP-FPM/kontainer PHP.
- Topologi NPM/container-only nginx: code() hanya probe https://127.0.0.1 sehingga semua hasil 000 dan dihitung "blocked" (PASS palsu untuk stage 3/4/5, OPEN palsu untuk 2/7). Diverifikasi 2026-12-09 di 72.61.209.134: koreksi via http://192.168.32.5 (docker inspect nginx_gajian_services) + Host header memberi 404/302/200 nyata. Juga: stage 8 melaporkan PASS saat ufw inactive (tidak ada rule ALLOW yang cocok) padahal itu berarti origin terbuka total; stage 6 melaporkan PASS '?' saat path WWW_ROOT default tidak ada (dev memakai /var/www/dashboardGajian/src).
- Stage 1 (APP_KEY reuse) hanya iterasi `docker ps`. Proses host-native (php-fpm, artisan horizon, queue:work) membawa APP_KEY di /proc/PID/environ dan luput dari `docker inspect`. Diverifikasi 2026-12-09 di 72.61.209.134: 19 proses host-native membawa APP_KEY yang tidak terdeteksi stage 1, sementara stage 1 melaporkan PASS.