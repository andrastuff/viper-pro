---
name: remotion-viral-news
description: "Video berita viral Indonesia harian 9:16 (1080x1920, 30fps, 45-60 dtk) dengan Remotion/React/TS: riset berita dari 2+ sumber, narasi ElevenLabs, subtitle per kata, musik/SFX buatan sendiri, render MP4 H.264, plus thumbnail, sumber dan caption."
version: 1.0.0
tags: ["remotion", "video", "news", "tiktok", "reels", "shorts", "indonesia"]
---

# remotion-viral-news SOP

# remotion-viral-news

Video berita vertikal harian (TikTok/Reels/Shorts) dalam Bahasa Indonesia. Template Remotion 4.0.549 sudah terbukti pada 11 Des 2026. Untuk edisi baru cukup ganti data. Komponen tidak perlu diubah.

## Template
- Snapshot beku: `/etc/viper/data/templates/remotion-viral-news-v1.tar.gz` (sha256 `91dd2ddeb796fb0d97a235f232ae86a7eaa1f4b88d9270f4540eb1c14025318c`). Isinya kode tanpa node_modules/out/public.
- Siapkan proyek kerja: `bash scripts/bootstrap.sh <dir>` (skrip skill ini). Skrip mengekstrak template, menjalankan `npm ci`, dan membuat `public/{img,vo,sfx}`.
- Struktur:
  - `src/data/news.ts`: fakta, kandidat/angka, timeline, sumber, kredit foto. **Hanya file ini + script.json yang diganti per edisi.**
  - `script.json`: naskah per kalimat (id s1..sN, scene hook|intro|main|impact|closing, text).
  - `src/data/timeline.json`: DIHASILKAN oleh `scripts/prep-audio.mjs`. Jangan ditulis manual.
  - `src/config/video.ts`: 1080x1920, 30 fps, palet, MIX (musicBed 0.3, musicUnderVoice 0.085, voice, sfx).
  - `src/components/`: NewsHook, AnimatedHeadline, NewsFootage, AnimatedTimeline, DataVisualization, DynamicSubtitle, LowerThird, SourceCredits, Outro, Atmosphere (grain, gradien, partikel).
  - `src/scenes/Scenes.tsx` dan `src/NewsVideo.tsx`: 5 adegan dengan @remotion/transitions, ducking musik, dan SFX cue.
  - `src/Thumbnail.tsx`: komposisi still `Thumbnail`.
  - `scripts/fetch_images.py`: unduh foto Wikimedia Commons beserta lisensinya ke `public/img/credits.json`.
  - `scripts/prep-audio.mjs`: memproses VO, membuat timeline, dan membuat musik/SFX prosedural.
  - `scripts/qa.mjs`: QA audio dan visual terukur.
  - `scripts/render.sh`: render MP4 dan thumbnail.
- Kalau struktur adegan berita baru berbeda (misalnya bukan 2 kandidat), sesuaikan `Scenes.tsx` seperlunya dan tetap pakai komponen yang ada.

## Langkah
1. **Riset** (real-time, jangan dari ingatan): ambil RSS Google News Indonesia `https://news.google.com/rss?hl=id&gl=ID&ceid=ID:id` dan cari topik per kata kunci (`/rss/search?q=...&hl=id&gl=ID&ceid=ID:id`). Daftar 5 berita terpopuler hari ini, lalu pilih 1. Buka artikel asli di antaranews.com, detik.com, atau cnbcindonesia.com dengan browser_fetch. Link news.google.com tidak bisa dibuka langsung, jadi cari URL penerbit lewat RSS search atau situs penerbit. Setiap fakta harus didukung **minimal 2 sumber**. Fakta yang hanya punya 1 sumber dilaporkan sebagai single-source. Jangan mengarang kutipan atau angka.
2. **Naskah**: 10-13 kalimat, sekitar 130-150 kata, supaya durasinya 50-58 detik setelah tempo 1.17x. Hook tanpa clickbait menyesatkan. Penutup berisi pertanyaan untuk audiens. Tulis angka dengan cara yang mudah diucapkan, lalu tambahkan bentuk ucapannya ke peta `SPOKEN` di prep-audio.mjs (angka dan akronim) supaya timing per kata akurat.
3. **Aset foto**: `python3 scripts/fetch_images.py` (urllib, tanpa paket tambahan). Pakai hanya lisensi Public domain/CC0/CC BY(-SA) dan catat kreditnya. Foto berita komersial (detik/CNBC) **tidak boleh** dipakai. Unduhan harus dijeda 2-3 detik dan memakai ukuran thumbnail standar Commons (lihat pitfall).
4. **VO**: elevenlabs_synthesize per kalimat. Suara yang dipakai: Daniel/Brian (penyiar), stability 0.5, similarityBoost 0.75. Simpan ke `public/vo/s1.mp3`..`sN.mp3`. Teks dikirim ke layanan eksternal. Untuk berita publik, ini sudah termasuk dalam permintaan pembuatan video.
5. `node scripts/prep-audio.mjs`: menghasilkan timeline.json, music.wav, dan SFX. Periksa total durasinya 45-60 detik. Kalau lebih dari 60 detik, potong kalimat narasi dan pindahkan faktanya ke teks layar.
6. Isi `src/data/news.ts`, lalu jalankan typecheck: os_project_check checks ["typecheck"] di direktori proyek. Targetnya 0 error.
7. **Preview frame**: `npx remotion still NewsVideo out/frames/fN.png --frame=N` untuk satu frame per adegan, lalu periksa dengan os_image_read. Kalau os_image_read gagal, laporkan bahwa QA visual belum dilakukan secara langsung. Jangan klaim lolos.
8. **Render**: `bash scripts/render.sh 1` dijalankan sebagai unit terpisah, misalnya `systemd-run --unit=remotion-render-$(date +%s) --working-directory=<dir> bash scripts/render.sh 1`. Pantau `out/render.done` (isinya `RENDER=0 THUMB=0` jika berhasil) dan `out/render.log`.
9. **QA**: `node scripts/qa.mjs out/viral-news.mp4` mengukur puncak dB, selisih VO dan musik, jeda sunyi, frame hitam, dan pergantian visual per detik. Cek juga ffprobe: h264, 1080x1920, 30 fps, aac, durasi.
10. **Output** ke `/etc/viper/data/output/`: viral-news.mp4, thumbnail.png, narration.txt (naskah dan timing), sources.json (URL, penerbit, waktu terbit, fakta yang didukung, kredit foto), social-caption.txt (judul, caption, hashtag). Lalu panggil artifact_publish.

## Pitfall yang sudah terbukti (11 Des 2026)
- **Render di-OOM-kill** kalau dijalankan dari job/shell Viper dengan concurrency tinggi. Pakai `--concurrency=1` sampai 2 sebagai unit systemd-run terpisah.
- **ffmpeg bawaan Remotion versinya minimal**: tidak ada f32le, rawvideo, atau sebagian filter. Pakai WAV pcm_s16le dan PNG. Perlu `LD_LIBRARY_PATH=node_modules/@remotion/compositor-linux-x64-gnu`. Tidak ada ffmpeg sistem.
- **Wikimedia**: HTTP 429 kalau unduhan terlalu rapat, dan HTTP 400 kalau lebar thumbnail bukan ukuran standar (pakai mis. 960/1280 sesuai https://w.wiki/GHai). Kalau gagal, buat kartu tipografi tanpa foto. Jangan pakai placeholder.
- os_image_read bisa gagal di sesi ini. QA visual harus dilaporkan jujur.
- Shell membatasi `cat`/`head`. Untuk membaca file pakai os_file_read.
- Jarak antar-pergantian visual besar bisa lebih dari 4 detik di adegan main/impact. Tambahkan pergantian sub-visual (zoom foto, kartu angka) supaya ada pergantian tiap 2-4 detik.
- Musik dan SFX buatan sendiri (prosedural) bebas royalti, tapi bukan orkestra sungguhan. Sampaikan ini ke pengguna.
- Lisensi Remotion: gratis untuk individu/perusahaan kecil (≤3 orang). Selain itu perlu company license.

## Laporan akhir
Sebutkan: 5 kandidat berita dan alasan pemilihan, fakta single-source, hasil typecheck, ffprobe, QA audio/visual (angka), adegan yang tidak lolos, aset yang gagal, dan lampiran yang benar-benar terbit (downloads[]).
