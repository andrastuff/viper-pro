---
name: ci-cd-doctor
description: Diagnosa dan perbaiki error CI/CD, GitHub Actions, Docker build, TypeScript typecheck, dan test failures secara sistematis.
version: 1.2.0
tags: [cicd, docker, testing, debugging]
---

# CI/CD & Build Doctor

Gunakan skill ini saat pipeline build, Docker, typecheck, atau unit test gagal.

## Alur Diagnosa
1. **Tangkap error pertama (root cause):** baca log/output kegagalan paling awal (jangan hanya gejala berantai di akhir).
2. **Reproduksi lokal secara terarah:** jalankan hanya check/test yang gagal lewat `os_project_check` atau `os_shell_exec`.
3. **Periksa konfigurasi terkait:** `package.json`, `tsconfig.json`, `Dockerfile`, workflow `.github/workflows/*.yml` (bila ada).
4. **Terapkan fix minimal + verifikasi ulang:** pastikan seluruh check terkait lulus sebelum melaporkan selesai.

## Per jenis kegagalan
- **Typecheck/lint:** perbaiki tipe atau kode, jangan melonggarkan aturan (`any`, `@ts-ignore`, menonaktifkan rule) kecuali pengguna menyetujui dan alasannya dicatat di komentar.
- **Test gagal:** bedakan *regresi* (kode berubah, test benar) dari *test usang* (perilaku sengaja berubah). Jangan menghapus atau men-skip test agar lulus. Jalankan test yang sama dua kali; bila hasilnya berubah, itu *flaky*: cari sumber waktu/urutan/jaringan, bukan sekadar mengulang.
- **Docker build:** baca layer pertama yang gagal; periksa versi base image, cache yang basi, `.dockerignore`, dan arsitektur (arm64 vs amd64).
- **GitHub Actions:** bandingkan dengan run hijau terakhir (`gh run list`, `gh run view --log-failed`); bedakan gagal lingkungan (secret hilang, runner, rate limit) dari gagal kode.
- **Dependensi:** perubahan `package-lock`/versi terkunci? Pasang ulang bersih sebelum menyimpulkan.

## Aturan
- Satu penyebab per perbaikan. Jangan menggabungkan perbaikan tak terkait.
- Jangan memakai `--no-verify`, `--force`, atau mengubah branch protection untuk meloloskan CI.
- Perubahan pada file workflow, secret, atau konfigurasi produksi butuh persetujuan pengguna.

## Laporan akhir
Tulis: penyebab akar (satu kalimat), bukti (baris log), perubahan yang dibuat (`file:line`), perintah verifikasi yang dijalankan beserta hasil lulus/gagalnya, dan risiko yang tersisa. Bila belum bisa direproduksi lokal, katakan terus terang.

## Contoh diagnosis ringkas
```
Gagal: job "test" di GitHub Actions (run 1234)
Akar: step "npm ci" -> ERESOLVE (peer dep react@19 vs lib@^18) - muncul sejak commit a1b2c3 yang menaikkan react
Bukti: baris log 212-230; run hijau terakhir memakai lockfile lama
Perbaikan: naikkan lib ke ^19 (package.json:34) atau pin react ke 18; saya usulkan yang pertama
Verifikasi: npm ci (lulus), npm run check (0 violations), npm test (568 lulus)
Risiko tersisa: lib@19 baru, ubah perilaku X (periksa changelog)
```

## Alat yang berguna
`gh run list --limit 5`, `gh run view <id> --log-failed`, `gh pr checks <n>`, `docker build --progress=plain`, `os_project_check` (typecheck, test, lint). Bandingkan dengan run hijau terakhir untuk menemukan perubahan yang memicu.

## Kasus tepi
- Gagal hanya di CI, lulus lokal: bandingkan versi Node/OS, variabel lingkungan yang hilang, urutan tes, zona waktu/locale, dan berkas yang terabaikan git.
- Gagal intermiten: jalankan ulang tiga kali; catat sebagai flaky dengan penyebab terduga, jangan menyatakan "sudah beres" setelah satu run hijau.
- Rahasia hilang di CI: laporkan nama secret yang dibutuhkan; jangan membuat atau menampilkannya.

## Skill terkait
`systematic-debugging`, `regression-baseline-check`, `pre-commit-review`, `github`.
