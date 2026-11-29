---
name: code-security-audit
description: Audit keamanan kode & konfigurasi (OWASP Top 10, secret leak, SQL injection, command injection, auth bypass, path traversal).
version: 1.2.0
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

## Tingkat keparahan
- **Critical:** dapat dieksploitasi tanpa login atau membocorkan rahasia/seluruh data (RCE, auth bypass, secret produksi di repo).
- **High:** butuh akun biasa tetapi berdampak besar (IDOR lintas pengguna, SQL injection, path traversal ke file sensitif).
- **Medium:** butuh kondisi khusus atau dampak terbatas (XSS tersimpan di area admin, CSRF pada aksi non-kritis).
- **Low:** hardening (header, pesan error terlalu detail, kebijakan rate limit).

## Aturan
- **Baca-saja.** Jangan menjalankan eksploit, payload, atau memindai sistem yang bukan milik pengguna. Bukti cukup berupa baris kode dan jalur serangan yang dijelaskan.
- **Samarkan rahasia** yang ditemukan: tampilkan lokasi dan 4 karakter pertama saja, tidak pernah nilai penuhnya, dan sarankan rotasi.
- Pisahkan **terkonfirmasi** (jalur kode dan inputnya jelas) dari **perlu diperiksa** (butuh konteks runtime). Jangan menggelembungkan jumlah temuan.
- Periksa guard yang sudah ada sebelum melapor (validasi di lapisan lain, allowlist, escaping otomatis) untuk menghindari false positive.

## Format laporan
Per temuan: `[Severity] judul` | `file:line` | apa masalahnya | skenario serangan satu kalimat | perbaikan minimal (diff atau guard) | cara memverifikasi perbaikan. Akhiri dengan ringkasan hitungan per severity dan hal yang **tidak** diperiksa.

## Cakupan yang disarankan untuk repositori ini
Rute HTTP (`apps/core/src/**/routes.ts`, `apps/ui/src/app/api/**`): autentikasi dan guard peran, validasi input (zod), CSRF/origin pada rute yang mengubah data, SSRF pada fetch URL pengguna, path traversal pada akses berkas, eksekusi shell/skrip, penyimpanan dan pencatatan rahasia, kebijakan persetujuan tool (`tool-policy.ts`), serta penanganan token/sesi.

## Contoh temuan
```
[High] apps/ui/src/app/api/workspace/terminal/route.ts:35 - menjalankan perintah shell dari body POST tanpa autentikasi
Skenario: halaman web lain di browser pengguna memanggil http://localhost:3100/api/workspace/terminal dan menjalankan perintah
Perbaikan: wajibkan sesi/token, periksa Origin, dan batasi perintah; uji: POST tanpa kredensial harus 401
```

## Kasus tepi
- Temuan di kode uji atau fixture: tandai sebagai informasi, bukan risiko produksi.
- Dugaan yang butuh konteks runtime: kategori "perlu diperiksa", sebut apa yang harus dipastikan.
- Rahasia yang sudah ada di riwayat git: sarankan rotasi, bukan hanya menghapus dari berkas.

## Skill terkait
`pre-commit-review`, `sdlc-review`, `systematic-debugging`.
