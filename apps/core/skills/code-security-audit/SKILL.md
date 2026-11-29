---
name: code-security-audit
description: Audit keamanan kode & konfigurasi (OWASP Top 10, secret leak, SQL injection, command injection, auth bypass, path traversal).
tags: [security, audit, owasp, review]
---

# Code Security Audit

Gunakan skill ini saat diminta mengecek kerentanan keamanan pada repository, API route, atau script.

## Langkah Audit
1. **Cari titik masuk & permukaan risiko** dengan `os_grep` (jangan baca seluruh repo):
   - Auth/session: token verification, role check, `owner`-only guards.
   - Input/DB: query SQL terinterpolasi, `JSON.parse` tanpa validasi, path join tanpa boundary check.
   - Shell/Command: `exec`, `child_process`, `eval`, `vm` tanpa pembatasan.
   - Secret leak: API key, token, private key, atau `.env` yang terbaca/tercetak di log atau error.
2. **Verifikasi tiap temuan** dengan membaca blok fungsi terkait (`os_file_read` rentang baris) — hanya laporkan temuan yang terkonfirmasi di kode nyata beserta `file:line` dan dampak.
3. **Sertakan rekomendasi perbaikan konkret** (minimal diff / guard) dan urutkan berdasarkan severity (`Critical`, `High`, `Medium`, `Low`).
