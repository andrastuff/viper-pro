---
name: regression-baseline-check
description: "Bandingkan hasil tes sebelum dan sesudah perubahan dengan baseline worktree git, lalu pisahkan regresi nyata dari kegagalan lingkungan atau tes yang bergantung pada .env."
version: 2.0.0
tags: ["testing", "debugging", "verification"]
---

# regression-baseline-check SOP

# Regression Baseline Check

Gunakan skill ini saat suite tes gagal dan perlu tahu apakah kegagalan itu disebabkan perubahan kita atau sudah ada sebelumnya.

## Prinsip
- Jangan menyimpulkan regresi atau bukan dari satu kali run. Bandingkan dengan baseline.
- Jalankan tes dengan flag yang sama persis seperti skrip `npm test` di package.json. Menjalankan `node --test` langsung tanpa `--import tsx` akan gagal di level file dan tidak membuktikan apa pun.

## Langkah
1. Catat kegagalan tree kerja: jalankan suite dan kumpulkan baris `not ok` beserta nomornya.
2. Buat baseline: `os_git_worktree_create` dengan `includeWorkingTree: false` agar perubahan belum commit tidak ikut. Dependensi di-link dari repo utama.
3. Jalankan suite yang sama di cwd worktree, lalu kumpulkan kegagalannya.
4. Bandingkan dua daftar. Kegagalan yang muncul di keduanya adalah kegagalan lama. Yang hanya muncul di tree kerja adalah kandidat regresi.
5. Untuk tiap kandidat, cek apakah tes itu memakai modul yang diubah (grep impor). Tes yang tidak mengimpor modul yang diubah hampir pasti bukan regresi.
6. Ulangi kandidat 3 kali. Jika hasilnya berbeda antar run, tandai flaky.
7. Cek ketergantungan lingkungan: tes yang membaca environment dari `.env` bisa berbeda antara tree utama dan worktree, karena `.env` diabaikan git dan tidak ikut worktree. Periksa hanya nama variabel dan keberadaan file, jangan membaca nilai rahasia.

## Pelaporan
- Sebutkan jumlah lulus dan gagal untuk tiap kondisi.
- Pisahkan tiga kelompok: kegagalan lama yang sama, kandidat regresi, dan flaky/lingkungan.
- Jangan menyatakan "tidak ada regresi" kecuali kandidat regresi sudah diverifikasi.

## Pembersihan
- Worktree baseline tidak dihapus otomatis. Tanyakan persetujuan sebelum membersihkan.

## Pitfall
- Worktree tidak punya `.env`. Tes yang bergantung pada variabel di `.env` bisa gagal atau lulus berbeda dari tree utama.
- Tes inspeksi proses bisa gagal di worktree karena lingkungan proses berbeda.

## Perintah acuan (untuk repositori ini)
- Core: `cd apps/core && node --env-file-if-exists=../../.env --import tsx --test tests/*.test.mjs`.
- UI: `cd apps/ui && npx vitest run`.
Selalu pakai flag yang sama di tree kerja dan worktree. Kumpulkan hanya baris `not ok` dan ringkasan `# pass`/`# fail`.

## Contoh laporan
```
Tree kerja: 547 lulus, 3 gagal | Baseline (worktree bersih): 548 lulus, 2 gagal
Kegagalan lama (sama di keduanya): python-cwd, video skill (lingkungan Python)
Kandidat regresi: "usage summary rows" - mengimpor src/usage/summary.ts (diubah) -> 3 dari 3 run gagal -> REGRESI NYATA
Flaky/lingkungan: tidak ada
```

## Mengurangi kebisingan
- Bandingkan menurut **nama tes**, bukan nomor urut (nomor bergeser ketika tes ditambah).
- Jalankan kandidat secara terisolasi (`--test-name-pattern`) untuk memastikan bukan efek urutan.
- Bila baseline juga gagal total (mis. dependensi tidak terpasang di worktree), perbaiki lingkungan dulu; perbandingan tidak bermakna.

## Kasus tepi
- Perubahan sudah di-commit: bandingkan dengan commit induk; buat worktree dari commit itu.
- Tes lambat/mahal: jalankan hanya paket yang mengimpor modul yang berubah untuk kandidat, dan jalankan suite penuh sekali.
- Database/port bersama: pastikan dua suite tidak berjalan bersamaan.

## Skill terkait
`pre-commit-review`, `sdlc-review`, `systematic-debugging`, `ci-cd-doctor`.
