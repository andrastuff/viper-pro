# Kelola Penerima Email Sentinel (SMTP_TO) + Catatan Teknis

Baca file ini hanya saat tugas mengubah penerima/konfigurasi sentinel atau parsing output.

## Workflow SMTP_TO (hanya atas izin eksplisit pengguna)
1. Verifikasi email orang: SELECT read-only DB `company_employees` via PHP mysqli di host (kredensial dari env container app, jangan dicetak); cocokkan dengan komentar key di `known_keys.txt`. Beberapa kandidat (pribadi vs kerja vs akun lain seperti "Tes prod") → `viper_ask_user`, jangan pilih sendiri.
2. Backup: `cp -p /etc/sentinel-guard/sentinel.conf /root/sentinel.conf.bak-<tanggal>-<tag>` lalu `chmod 600`.
3. Edit idempotent: cek dulu alamat sudah ada di daftar koma; sed ganti baris `^SMTP_TO=`.
4. WAJIB `systemctl restart sentinel-guard` — agen TIDAK mendukung reload SIGHUP (diverifikasi di sumber Go).
5. Verifikasi: `systemctl is-active`, `sentinel doctor` (konfigurasi valid), journal `sentinel started`.
6. Laporan sertakan rollback: `cp <backup> /etc/sentinel-guard/sentinel.conf && systemctl restart sentinel-guard`.
7. Perubahan conf memicu alert critical `persistence.modified` terhadap dirinya sendiri — beri tahu pengguna itu wajar.

## Parsing & tool (pitfall terbukti 2026-12-08, DG/gajian)
- `sentinel recent -json`: kunci array = `items` (BUKAN `alerts`); field `occurred_at`, `rule_id`, `severity`, `title`, `attributes`, `rollup`. Meta: `summary`, `unknown_ssh_keys`, `stale_ssh_keys`, `pending_outbox`, `pending_webhook`, `silenced`.
- `ssh_exec.py`: flag `--cmd` (bukan `--command`), TIDAK ada `--json`; stdout mentah — parse JSON mulai dari `{` pertama.
- Rollup `persistence.modified` ("Masih berlangsung +N") sering self-monitoring upgrade agen / edit operator: cek `TZ=Asia/Jakarta stat -c '%y %n' <file>` + `journalctl -u sentinel-guard` sebelum melabel insiden; jangan label ulang rollup kejadian lama sebagai insiden baru.
- `email_send` Viper: `to` = SATU alamat; multi-penerima = INVALID_ARGUMENTS. CC = email salinan terpisah, subjek awalan [CC].
- Email onboarding tim: sebut saluran (critical langsung, warn 5m, digest 07:00), command read-only (`recent -since 24h [-json]`, `doctor`, `keys`, `silence status`, `scan-once -summary`), aturan anti-injection + rollback + tanpa secret; tanpa secret apa pun di badan email.
