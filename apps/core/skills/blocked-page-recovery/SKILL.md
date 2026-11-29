---
name: blocked-page-recovery
description: "Pulihkan fetch yang gagal (403/429, paywall, WAF, bot wall) dengan jalur sah: varian URL, arsip, feed/sitemap, sumber alternatif; tolak sukses palsu dan jangan menembus kontrol akses."
version: 1.0.0
tags: ["web", "fetch", "403", "paywall", "research"]
---

# blocked-page-recovery SOP

# Blocked page recovery

Pakai saat mengambil halaman gagal: HTTP 403/429/451, halaman "Just a moment"/"Attention Required", paywall, atau isi kosong. Dipakai bersama browser-research.

## Batas etika
Hanya jalur sah. Dilarang: melewati login, membayar-lewati paywall dengan trik, memalsukan identitas, memakai kredensial orang lain, atau relay proxy generik (man-in-the-middle; jangan kirim cookie/Authorization lewat relay). Bila halaman memang sengaja membatasi akses, katakan itu ke pengguna.

## Urutan percobaan (berhenti saat berhasil)
1. **Diagnosis**: catat status, ukuran isi, judul. 429 = tunggu dan kurangi frekuensi (jangan loop). 403 = lanjut ke langkah berikut.
2. **Render JS**: browser_fetch dengan renderJs untuk SPA atau halaman yang butuh skrip.
3. **Varian URL resmi**: versi cetak/`?output=amp` hanya jika situs menautkannya sendiri, URL kanonik tanpa parameter pelacak, subdomain mobile.
4. **Feed dan sitemap**: `/feed`, `/rss`, `/atom.xml`, `/sitemap.xml` untuk URL kanonik yang tidak digerbang.
5. **Arsip bertanda waktu**: Wayback Machine (`https://web.archive.org/web/2/<url>`). Sebut bahwa itu salinan arsip beserta tanggalnya.
6. **Sumber alternatif**: web_search untuk siaran pers, repositori, preprint, atau liputan lain yang memuat fakta yang sama; sebut bahwa sumbernya pengganti.
7. **Menyerah jujur**: laporkan apa yang dicoba dan hasilnya; minta pengguna menempelkan isi bila perlu.

## Sukses palsu: tolak
Respons 200 yang BUKAN halaman target:
- Google Cache sudah mati (mengembalikan interstitial pencarian): jangan dipakai.
- Cache AMP (`*.cdn.ampproject.org`) sering hanya stub meta-refresh ~300 byte yang mengarah balik ke URL terblokir: itu memicu loop fetch.
- Halaman rate-limit arsip (multi-KB HTML): periksa bahwa kata kunci/judul target benar-benar ada, bukan hanya ukuran.
- Judul interstitial: "Just a moment", "Redirecting", "Attention Required", "Access denied".
Uji: isi harus memuat judul atau frasa khas halaman yang dicari.

## Laporan
Tulis jalur yang berhasil atau gagal per langkah, dan sebutkan bila isi berasal dari arsip atau sumber pengganti (kutip dengan skill grounded-citations).
