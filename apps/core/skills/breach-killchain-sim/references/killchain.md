# Attacker kill-chain (gajian, 27 Nov – 7 Dec 2026)

Mapping of each simulation stage to the real breach, from
`insiden-gajian-asal-serangan-2026-12-07.md`. Attribution analysis (see the
incident doc §12) showed the operator used a **custom GitHub secret scanner
(`ghscan`) + bespoke Python + ffuf + chisel**, handle `artx72` — **not** the
ARTEX autonomous platform. The naming similarity "artx" ≈ "ARTEX" is the
operator's persona, not evidence of the tool.

## The real chain

1. **Entry — leaked secret in git.** `ghscan` harvested `.env.save` from the
   GitHub repo (commit `6ee30a97`, Mar 2025) → dashboard **APP_KEY** (sha
   `f4b1169dcaf0`). This is the root cause, not a Laravel CVE.
2. **Data already leaking since 27 Nov** via an **anonymous-public MinIO bucket**
   (`?list-type=2`, 2,889 files) and the **unauthenticated IDOR**
   `GET /api/v1/payments/get-info?id=` (684 invoices).
3. **RCE** — with the APP_KEY and `SESSION_DRIVER=cookie`, a Laravel
   deserialization gadget chain ran `system()` via a crafted cookie.
4. **Root** — Laravel cron ran as root; `bootstrap/cache` poisoning → setuid
   bash → SSH keys (`artxroot`) → root from `127.0.0.1`.
5. **Loot** — bank/PIVOT creds, Vault AppRole pulled from `.env` (`.vl.sh`),
   DB dump scripts, chisel SOCKS tunnel to `45.194.39.133:18444`.

## Why these stages

| Stage | Guards against | Fix that closes it |
|---|---|---|
| 1 | reused leaked APP_KEY | rotate on **all** services (dashboard done; auth-dg/v2-auth-dg still open as of 9 Dec) |
| 2 | IDOR | route removed / auth + ownership check |
| 3 | open object store | private bucket, presigned-only, no anon list |
| 4/5 | webshell + ignition | nginx serves only `index.php`, 444 on IOC paths |
| 6 | cookie RCE | `SESSION_DRIVER=file`, `disable_functions` in FPM pool |
| 7 | arbitrary upload | auth + magic-byte validation, server-chosen name |
| 8 | Cloudflare bypass | lock origin 80/443 to Cloudflare ranges (still open) |
| 9 | root persistence | key-only, no root-from-localhost, WARP-only SSH |

## Extended probes (not in the original chain, added for red-team depth)

- **E1 `/api/meta/*`** — the attacker enumerated employees via
  `GET /api/meta/companies?employee_id_card=…` (200 in the logs). If still
  unauthenticated, it is a standing data-exposure / enumeration primitive.
- **E2 `files/open?ref=<url>`** — a signed-URL proxy that accepts a full URL.
  Probe for arbitrary object fetch and SSRF (e.g. cloud metadata).
- **E3** — any other rotated-but-not secret (JWT, DB, Redis) is a skeleton key;
  extend stage 1 with their known-leaked shas.

## Known-leaked indicators

- APP_KEY sha256 prefix: `f4b1169dcaf0`
- Operator markers: `artx`, `ARTX`, `artx72`, `0977e30b.php`, `health_check_9f4c2`,
  `X_ARTX_THOT`, chisel auth `artx72:...`, egress `45.194.39.133`.
