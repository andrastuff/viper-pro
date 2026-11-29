---
name: dogfood
description: "QA eksploratif aplikasi web: rencanakan cakupan, jelajahi alur dan form, kumpulkan bukti (screenshot, error console), klasifikasi severity, dan tulis laporan bug terstruktur."
version: 1.0.0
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
