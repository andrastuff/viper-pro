---
name: reels-copywriter
description: Naskah dan copy Reels/TikTok/Shorts bahasa Indonesia yang menahan penonton - 5 varian hook 3 detik, naskah lisan bertempo (2,3 kata/detik) dengan ejaan ucapan, teks layar ≤8 kata, CTA tunggal, caption postingan, dan hashtag - siap dipakai storyboard remotion-video. Termasuk evaluasi hook dari insights.
version: 1.0.0
tags: [copywriting, reels, tiktok, hook, social, marketing, script]
---

# Reels Copywriter

## Kapan dipakai
Sebelum `remotion-video` untuk konten promosi/sosial, atau saat pengguna minta "naskah Reels", "caption IG", "hook", "ide konten".

## Input yang harus jelas
Produk/penawaran, target penonton (siapa, masalahnya apa), tujuan (awareness, leads, penjualan, follow), CTA (URL/WA/promo/kode), durasi, nada (santai, profesional, lucu), dan fakta yang boleh dipakai (dari website/brief; jangan mengarang angka atau testimoni).

## 1. Hook (0–3 detik): tulis 5 varian, rekomendasikan 1
| Pola | Contoh |
|---|---|
| Pertanyaan masalah | "Capek bayar API yang jarang kepakai?" |
| Angka/hasil mengejutkan | "Rp10.000 doang buat mulai pakai 23 API." |
| Kontras | "Bukan langganan. Bayar kalau berhasil." |
| Larangan/kesalahan | "Jangan top up API sebelum tahu ini." |
| Hasil akhir dulu | "Ini dashboard yang ngurus 8 aplikasi sekaligus." |
Aturan: ≤10 kata, spesifik, langsung ke penonton ("kamu/Anda"), tanpa salam pembuka, tanpa nama brand di kalimat pertama.

## 2. Naskah lisan
- Tempo 2,3 kata/detik: 15 dtk ≈ 35 kata, 30 dtk ≈ 70, 60 dtk ≈ 140.
- Struktur: Hook → masalah/nilai → 2–3 bukti (fitur nyata, angka bersumber, screenshot) → CTA → (opsional) kalimat penutup yang menyambung ke hook agar video terasa loop.
- Kalimat pendek, bahasa sehari-hari ("ngurus", "kencang"), tanda tanya/seru untuk intonasi, koma untuk jeda.
- **Ejaan ucapan** (narasi dibaca TTS): angka ditulis kata ("sepuluh ribu rupiah", "dua puluh tiga persen"), singkatan dieja ("A-P-I", "Q-R-I-S" atau "kris"), URL diucapkan ("a-p-i titik deeportal titik tech"). Di layar tetap ditulis normal (Rp10.000, API, api.deeportal.tech); bila narasi memakai ejaan ucapan, isi `captionText` scene dengan versi tulisannya agar caption tidak menampilkan "a-p-i".

## 3. Teks layar per scene
≤8 kata per judul, ≤5 poin per daftar, 1 angka besar per stat; teks layar melengkapi narasi, bukan mengulang kata per kata. Isi `hook` (kotak putih di atas) dengan janji utama scene itu.

## 4. CTA
Satu tindakan, satu tujuan: "Daftar gratis di api.deeportal.tech", "Klik link di bio", "DM 'DEMO'". Ucapkan sekali, tampilkan besar di scene `cta`.

## 5. Caption postingan dan hashtag
- Baris pertama = hook versi teks (terlihat sebelum "selengkapnya"), 1–3 paragraf pendek, CTA, lalu 3–8 hashtag relevan (campuran niche + umum, bahasa Indonesia/Inggris sesuai audiens). Maksimal 2.200 karakter.
- Jangan menjanjikan hasil yang tidak bisa dibuktikan; klaim regulasi/keuangan harus sesuai sumber.

## Keluaran
1. Tabel 5 hook + rekomendasi beserta alasannya.
2. Naskah per scene: narasi (ejaan ucapan) | teks layar | visual yang disarankan (type remotion-video) | durasi.
3. Caption + hashtag.
4. Storyboard JSON siap `remotion-video` bila pengguna setuju.

## Belajar dari data
Bila skill `instagram-reels` tersedia, ambil insights Reel terakhir; hook dengan `ig_reels_avg_watch_time` dan `shares` tertinggi menjadi pola utama untuk varian berikutnya. Sebutkan dasar datanya.
