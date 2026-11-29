---
name: dogfood
description: "QA eksploratif aplikasi web: rencanakan cakupan, jelajahi alur dan form, kumpulkan bukti (screenshot, error console), klasifikasi severity, dan tulis laporan bug terstruktur."
version: 2.0.0
tags: ["qa", "testing", "web", "bug-report", "dogfood"]
---

# dogfood SOP

# Dogfood: QA eksploratif aplikasi web

Pakai saat pengguna minta "uji aplikasi ini", "cari bug", atau menyerahkan URL untuk QA. Untuk pengecekan tampilan setelah perubahan UI, pakai ui-visual-qa; skill ini lebih luas (alur, form, error).

## Masukan
URL target, cakupan (fitur tertentu atau "seluruh situs"), folder keluaran (default `output/dogfood/`). Hanya uji aplikasi milik pengguna atau yang diizinkan; jangan kirim form yang punya efek nyata (pembayaran, pengiriman pesan, hapus data) tanpa persetujuan.

## Alur 5 fase
1. **Rencana**: buat `output/dogfood/screenshots/`; petakan halaman: beranda, navigasi (header/footer), alur kunci (daftar, login, cari, checkout), form, kasus tepi (state kosong, 404, error).
2. **Jelajah** per halaman: buka dengan tool browser Viper (renderJs bila perlu); baca struktur (tautan, tombol, input); ambil screenshot dan nilai tata letak; coba tiap elemen interaktif; isi form dengan input valid, tidak valid, dan kosong; uji navigasi keyboard (Tab/Enter); periksa error konsol bila tool menyediakan. Bila tool browser tidak tersedia, katakan batasannya dan uji lewat HTTP (status, header, respons).
3. **Bukti** untuk tiap temuan: URL, langkah reproduksi, harapan vs kenyataan, error konsol, path screenshot bernama jelas (`issue-03-login-error.png`).
4. **Klasifikasi**: Severity Critical/High/Medium/Low x Kategori Fungsional/Visual/Aksesibilitas/Konsol/UX/Konten. Critical = data hilang, keamanan, alur utama mati.
5. **Laporan** `output/dogfood/report.md`: ringkasan (jumlah per severity), tabel temuan, detail per temuan, cakupan yang TIDAK diuji.

## Aturan
- Hanya laporkan yang benar-benar diamati; tandai dugaan sebagai dugaan.
- Reproduksi sekali lagi sebelum melabeli Critical/High.
- Satu temuan = satu akar masalah; jangan menggandakan gejala.
- Laporan jujur soal cakupan: halaman/alur yang tidak tersentuh harus disebut.
- Publikasikan laporan dengan artifact_publish bila pengguna perlu berkasnya.

## Templat temuan
```
### D-03 [High][Fungsional] Login gagal diam-diam dengan email berhuruf besar
URL: /login   Waktu: 2026-11-29 10:12
Langkah: 1) buka /login 2) isi "Ani@Contoh.com" + kata sandi benar 3) klik Masuk
Harapan: berhasil masuk (email tidak peka huruf besar-kecil)
Kenyataan: tombol berputar lalu kembali ke form tanpa pesan galat
Bukti: screenshots/issue-03-login-error.png; konsol: "401 INVALID_LOGIN"
Direproduksi: 2 dari 2 kali. Dugaan: normalisasi email di sisi server (dugaan, belum diverifikasi)
```

## Daftar periksa per jenis halaman
- **Form:** kosong, panjang berlebih, karakter khusus/Unicode, spasi di tepi, kirim ganda (klik dua kali), pesan galat terbaca dan menunjuk kolom yang salah, nilai tidak hilang saat galat.
- **Daftar/tabel:** kosong, satu item, banyak item (paginasi/urutan), pencarian tanpa hasil.
- **Autentikasi:** kata sandi salah, sesi kedaluwarsa, akses langsung ke URL terlindungi tanpa login.
- **Navigasi:** semua tautan memberi 200 atau pengalihan yang masuk akal, tombol Kembali, 404 kustom.
- **Aksesibilitas dasar:** urutan Tab, fokus terlihat, label pada input, teks alternatif gambar, kontras.
- **Konsol/jaringan:** galat JavaScript, permintaan gagal (4xx/5xx), peringatan konten campuran.

## Menilai severity dengan konsisten
Critical: kehilangan/kerusakan data, celah keamanan, alur utama tidak bisa dipakai. High: fitur utama rusak tetapi ada jalan memutar. Medium: fitur sekunder rusak atau UX membingungkan. Low: kosmetik, salah ketik.

## Kasus tepi
- Aplikasi butuh login: minta pengguna menyediakan akun uji; jangan memakai akun produksi atau meminta kata sandi di chat.
- Tidak ada akses browser: uji lewat HTTP dan nyatakan cakupan visual **tidak diuji**.
- Aplikasi memiliki efek nyata (email, pembayaran): uji hanya di lingkungan uji atau hentikan sebelum langkah terakhir.

## Skill terkait
`ui-visual-qa`, `browser-research`, `computer-use`, `code-security-audit`.
