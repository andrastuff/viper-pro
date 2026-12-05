---
name: news-short-video
description: "Resep video berita vertikal 9:16 (1080x1920, 25-60 detik) dengan ilustrasi 2D per adegan, karakter pembawa lip-sync, narasi ElevenLabs, dirender Remotion dan ffmpeg sistem."
version: 1.0.0
tags: ["video", "news", "remotion", "tiktok", "illustration"]
---

# news-short-video SOP

# News Short Video (kandidat)

Gunakan untuk video berita vertikal 1080x1920, 25-60 detik, dengan ilustrasi 2D per adegan dan karakter pembawa yang mulutnya bergerak mengikuti narasi.

## Prasyarat
- Node.js, npm, dan ffmpeg di PATH.
- Browser Chromium/Edge. Path diatur lewat VIPER_NEWS_BROWSER.
- Font Impact dan Arial. Di luar Windows, ganti fontFamily.
- Template ada di apps/core/skills/news-short-video/template. Jalankan npm ci sekali per mesin.

## Langkah
1. Tulis naskah per kalimat. Naskah harus disetujui pengguna sebelum sintesis, karena teks dikirim ke layanan eksternal.
2. Sintesis tiap kalimat terpisah dengan ElevenLabs. Suara wanita default: Alice (Xb7hH8MSUJpSbSDYk0k2) atau Matilda (XrExE9yKIg1WjnnlVkGX). stability 0.5, similarityBoost 0.75.
3. Gabungkan klip dengan jeda 0.3 detik. Hitung durasi tiap klip dan tetapkan batas adegan (SEG) dari durasi itu.
4. Hitung ulang amp.json dari narasi.mp3 untuk gerak mulut.
5. Render dengan render.ps1 -Comp Full2D. Hasilnya MP4 dari frame Remotion dan ffmpeg sistem.
6. QA: lihat frame setiap adegan dengan os_image_read. Jangan menyatakan selesai dari metadata saja.

## Wajib per adegan
- Latar: tempat jelas dengan 2-3 penanda visual.
- Aksi: satu gerak yang terlihat dalam 2 detik pertama adegan.
- Tokoh: siluet atau karakter kartun yang konsisten. Anak di bawah umur digambarkan sebagai siluet tanpa wajah detail. Kekerasan dan korban tidak divisualisasikan.
- Caption: satu frasa kunci, tidak mengulang narasi.
- Kartu berita atau ticker tidak boleh memuat judul yang terkesan berita nyata yang belum terkonfirmasi. Pakai teks netral.

## Rubrik video
- Gerbang unsur: keempat unsur harus terlihat. Satu gagal berarti adegan belum lulus.
- Aksi 2 detik: skor 3 jika jelas, 0 jika tidak ada gerak.
- Sinkron: skor 3 jika selisih kurang dari 0.5 detik. Harus didengar, tidak cukup dari durasi klip.
- Keterbacaan tanpa teks: konflik adegan dipahami dari gambar dan gerak saja.
- Lulus: semua adegan lulus gerbang unsur, rata-rata Aksi dan Sinkron minimal 2.

## Pitfall yang sudah terbukti
- Elemen HTML di dalam svg tidak tampil. Teks HTML harus berada di luar svg.
- Perintah shell rekursif diblokir.
- Klip ElevenLabs dapat memiliki hening di ujung. Sinkron tidak boleh dinilai hanya dari durasi.
- ffmpeg bawaan Remotion tidak tersedia di Windows arm64. Gunakan ffmpeg sistem.

## Batasan
- Caption belum memakai timestamp suara asli.
- Karakter sederhana. Animasi yang lebih kompleks butuh proyek khusus.
- Lisensi Remotion perlu dicek sebelum dipakai komersial.
