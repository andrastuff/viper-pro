---
name: web-screenshot
description: Screenshot asli halaman web (desktop 2880×1800 dan HP 1170×2532, retina) dengan Chrome headless, opsional satu halaman penuh untuk walkthrough, deteksi halaman kosong/error, dan mockup bingkai browser atau HP (PNG transparan). Bahan visual untuk video, deck, proposal, dan postingan.
version: 1.0.0
tags: [screenshot, web, mockup, video, marketing, chrome]
---

# Web Screenshot

## Kapan dipakai
Bahan visual nyata produk/website untuk `remotion-video` (scrapbook `visual.image`, `walkthrough`, `image` contain), presentasi, proposal, atau dokumentasi. Screenshot asli selalu lebih meyakinkan daripada kartu teks.

## Alur
1. Kumpulkan URL halaman yang menunjukkan nilai produk: beranda, harga, fitur utama, dashboard publik. Maksimal 12 per panggilan.
2. `skill_execute` dengan `{"urls": [...], "device": "both"}`. Untuk video Reels pakai versi `mobile` (tegak), untuk 16:9 pakai `desktop`. `fullPage: true` untuk `walkthrough` yang menggulir.
3. Baca hasil: `blank` berisi file yang hampir kosong (halaman belum termuat, login, error). Jangan pakai file itu; ulangi dengan `waitMs` lebih besar atau pilih halaman lain.
4. Lihat minimal satu screenshot per halaman sebelum dipakai: banner cookie/pop-up, data pribadi, atau isi yang salah tidak boleh masuk video.

## Hasil
- `<host-path>-desktop.png` / `-mobile.png`: tangkapan asli (retina).
- `-browser.png` / `-phone.png`: mockup bertepi bayangan dengan latar transparan (bar status ditambahkan pada HP agar pulau kamera tidak menutupi header situs).

## Catatan
- Hanya URL http(s). Halaman yang butuh login tidak bisa diambil kecuali publik.
- Bila teks situs terpotong di versi HP, kemungkinan halaman itu memang melebar di layar 390 px; laporkan ke pengguna sebagai temuan, jangan disembunyikan.
