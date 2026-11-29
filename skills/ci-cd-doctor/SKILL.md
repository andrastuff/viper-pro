---
name: ci-cd-doctor
description: Diagnosa dan perbaiki error CI/CD, GitHub Actions, Docker build, TypeScript typecheck, dan test failures secara sistematis.
tags: [cicd, docker, testing, debugging]
---

# CI/CD & Build Doctor

Gunakan skill ini saat pipeline build, Docker, typecheck, atau unit test gagal.

## Alur Diagnosa
1. **Tangkap error pertama (root cause):** baca log/output kegagalan paling awal (jangan hanya gejala berantai di akhir).
2. **Reproduksi lokal secara terarah:** jalankan hanya check/test yang gagal lewat `os_project_check` atau `os_shell_exec`.
3. **Periksa konfigurasi terkait:** `package.json`, `tsconfig.json`, `Dockerfile`, workflow `.github/workflows/*.yml` (bila ada).
4. **Terapkan fix minimal + verifikasi ulang:** pastikan seluruh check terkait lulus sebelum melaporkan selesai.
