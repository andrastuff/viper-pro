---
name: regression-baseline-check
description: "Bandingkan hasil tes sebelum dan sesudah perubahan dengan baseline worktree git, lalu pisahkan regresi nyata dari kegagalan lingkungan atau tes yang bergantung pada .env."
version: 1.0.0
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
