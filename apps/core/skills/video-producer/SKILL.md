---
name: video-producer
description: WAJIB untuk setiap permintaan video (jangan merakit ffmpeg sendiri). Membuat video penjelasan/presentasi/promosi beresolusi tinggi (1080p, 1440p, 4K; landscape, vertikal Reels/TikTok, square, 4:5) dengan narasi suara Gemini TTS, kartu judul/angka/poin/kutipan bermerek, gambar dan grafik dengan gerakan kamera halus, transisi, subtitle yang dibakar + file SRT, musik latar yang otomatis mengecil saat narasi, dan loudness standar platform. Cocok untuk executive summary, laporan bulanan, pitch, edukasi produk, dan konten sosial.
version: 1.1.0
tags: [video, tts, narration, presentation, executive-summary, social, reels, gemini]
---

# Video Producer (narasi + visual high-res)

## Kapan dipakai
Untuk video promosi, iklan, Reels/TikTok, atau yang butuh animasi kaya (angka menghitung, grafik tumbuh, caption karaoke), pakai skill `remotion-video`. Skill ini untuk laporan dan presentasi bernarasi yang cepat dan sederhana.

Pengguna minta "buat video", "video ringkasan", "video presentasi", "konten Reels/TikTok", "video 30 detik", atau ingin mengubah laporan, executive summary, deck, atau data menjadi video bernarasi. Untuk video dari footage kamera (editing klip panjang) skill ini hanya cocok bila footage dipotong menjadi gambar/stills; ini bukan editor timeline.

## Hasil
- `output/video/<judul>.mp4`: H.264 High (atau HEVC), yuv420p, `+faststart` (langsung bisa diputar di web/WhatsApp), AAC 48 kHz 192 kbps, loudness −14 LUFS (standar YouTube/Instagram/TikTok).
- `<judul>.srt`: subtitle bertimestamp (unggah sebagai caption terpisah di YouTube/LinkedIn).
- `<judul>.jpg`: thumbnail dari scene pertama.
- Kembalian JSON: `video`, `durationSeconds`, `resolution`, `fps`, `sizeMB`, `tts` (mesin suara yang dipakai), `warnings`.

## Alur kerja (wajib berurutan)
1. **Tanyakan rasio dulu (wajib).** Bila pengguna belum menyebut rasio atau platform, berhenti dan tanyakan sebelum menulis naskah; skill menolak render tanpa `format`. Tawarkan pilihan ini:
   | Rasio | `format` | Untuk |
   |---|---|---|
   | 9:16 | `9:16` (1080×1920) atau `vertical-4k` | Reels, TikTok, YouTube Shorts, Status WA, Story |
   | 16:9 | `16:9` (1920×1080), `landscape-1440p`, `landscape-4k` | YouTube, presentasi, website, LinkedIn |
   | 1:1 | `1:1` (1080×1080) | feed persegi, iklan katalog |
   | 4:5 | `4:5` (1080×1350) | feed Instagram/Facebook (paling banyak ruang di layar HP) |
   "Reels/TikTok/Shorts/Story" berarti 9:16 tanpa perlu bertanya lagi. Dalam pertanyaan yang sama, pastikan juga: tujuan dan penonton, durasi target, bahasa, dan sumber angka. Jangan mengarang angka: setiap angka di layar dan narasi harus berasal dari data pengguna atau dokumen yang sudah dibaca.
2. **Tulis naskah dulu, tampilkan ke pengguna.** Satu scene = satu gagasan. Patokan tempo narasi Indonesia ≈ 2,3 kata/detik:
   | Durasi target | Total kata narasi | Jumlah scene |
   |---|---|---|
   | 15 detik | 30–35 | 3–4 |
   | 30 detik | 60–70 | 5–6 |
   | 60 detik | 120–140 | 8–10 |
   | 2–3 menit | 280–400 | 14–22 |
   Scene pertama = hook/judul; scene terakhir = kesimpulan atau ajakan (CTA). Kalimat pendek, kata kerja aktif, tanpa singkatan yang sulit dibaca.
3. **Tulis storyboard** ke `input/<slug>-storyboard.json` (format di bawah). Dengan `os_file_write`, bukan ditempel ke chat.
4. **Jalankan** `skill_execute` dengan `{"storyboard": "input/<slug>-storyboard.json"}` dan `timeoutMs` 1800000 (render 4K atau >20 scene bisa beberapa menit; 1080p 6 scene ≈ 1–2 menit).
5. **QC sebelum menyerahkan** (wajib):
   - `warnings` kosong? Bila berisi fallback TTS, beri tahu pengguna: suara yang terdengar adalah suara offline macOS, bukan Gemini.
   - Narasi ada: `tts` tidak kosong dan video punya audio (`ffprobe -show_streams`); video tanpa suara bukan hasil akhir.
   - Rasio sesuai permintaan (`resolution` di kembalian).
   - Durasi sesuai target (±15%). Bila jauh lebih panjang, pangkas narasi; jangan mempercepat suara.
   - Ambil 2–3 frame (`ffmpeg -ss <detik> -i video -frames:v 1 frame.jpg`) dan periksa: teks tidak terpotong, angka benar, subtitle tidak menutupi konten penting.
6. Serahkan path `video`, `srt`, dan `thumbnail`; publikasikan dengan `artifact_publish` bila diminta.

## Format storyboard
```json
{
  "title": "Executive Summary PT Contoh 10M2026",
  "format": "9:16",
  "fps": 30,
  "voice": "Kore",
  "voiceStyle": "profesional, hangat, jelas, tempo sedang, seperti presenter berita bisnis; bahasa Indonesia",
  "subtitles": "burn",
  "transition": "fade",
  "brand": {"primary": "#2F6BFF", "accent": "#F5B700", "background": "#0B1324", "background2": "#13284B", "logo": "input/logo.png"},
  "music": "input/musik-berlisensi.mp3",
  "scenes": [
    {"narration": "Ini ringkasan kinerja sepuluh bulan pertama.", "visual": {"type": "title", "kicker": "Executive Summary", "heading": "PT Contoh", "subheading": "Januari – Oktober 2026"}},
    {"narration": "Pendapatan tumbuh dua puluh tiga persen.", "visual": {"type": "stat", "heading": "Pertumbuhan", "stats": [{"value": "+23%", "label": "Pendapatan YoY"}, {"value": "Rp84 M", "label": "Pendapatan 10M"}], "caption": "Sumber: laporan manajemen"}},
    {"narration": "Tiga pendorong utama ...", "visual": {"type": "bullets", "heading": "Pendorong utama", "items": ["...", "...", "..."]}, "transition": "smoothleft"},
    {"narration": "Grafik menunjukkan tren naik.", "visual": {"type": "image", "path": "output/chart.png", "fit": "contain", "heading": "Tren kuartalan"}},
    {"narration": "Operasional lapangan ...", "visual": {"type": "image", "path": "input/foto.jpg", "motion": "zoom-in", "caption": "Operasional"}},
    {"narration": "Fokus berikutnya ...", "visual": {"type": "quote", "text": "...", "author": "Direksi"}}
  ]
}
```

### Jenis visual
| `type` | Field | Dipakai untuk |
|---|---|---|
| `title` | `heading`, `subheading`, `kicker` | pembuka, pergantian bab |
| `stat` | `heading`, `stats` (1–3 × `{value,label}`) atau `value`+`label`, `caption` | angka kunci (KPI, pertumbuhan, nilai) |
| `bullets` | `heading`, `items` (≤6, pendek) | daftar alasan, langkah, rekomendasi |
| `quote` | `text`, `author` | kutipan, pesan kunci, penutup |
| `image` | `path`, `fit` (`cover` default, `contain` untuk grafik/screenshot), `motion` (`zoom-in`, `zoom-out`, `pan-left`, `pan-right`, `none`), `caption`, `heading` (untuk `contain`) | foto, grafik, screenshot dashboard |

Scene tanpa `narration` tampil `duration` detik (default 3,5). `minDuration` memperpanjang scene yang padat teks. Transisi per scene: `fade`, `fadeblack`, `dissolve`, `smoothleft/right/up/down`, `slideleft/right`, `wipeleft/right`, `circleopen`, `radial`, `zoomin`.

### Grafik yang tajam
Buat grafik dengan `python_execute` (matplotlib) **seukuran video**: 1080p → `figsize=(16,9), dpi=120`; 4K → `dpi=240`; latar putih atau transparan, font ≥ 18 pt, maksimal 5–7 batang/titik, label angka langsung di grafik. Lalu pakai `fit: "contain"`.

## Suara (Gemini TTS)
- Model default `gemini-3.8-flash-tts` (cepat); `gemini-2.5-pro-preview-tts` untuk kualitas tertinggi.
- Suara: `Kore` (tegas, perempuan; default bisnis), `Charon` (informatif, laki-laki), `Sulafat` (hangat), `Puck` (ceria, sosial), `Aoede` (ringan), `Schedar` (tenang), `Fenrir` (bersemangat). Pakai satu suara untuk seluruh video.
- `voiceStyle` adalah arahan sutradara (nada, tempo, persona) dan **tidak ikut dibacakan**.
- **Angka di narasi ditulis sebagaimana diucapkan**: "dua puluh tiga persen", "delapan puluh empat miliar rupiah", "Rp84 M" hanya di layar. Singkatan dieja sesuai ucapan ("y-o-y" → "secara tahunan", "PT" boleh). Nama asing yang sering salah ucap: tulis fonetis bila perlu.
- Kunci API `GEMINI_API_KEY` harus ada di `VIPER_SKILL_ENV_ALLOWLIST`. Hasil TTS di-cache di `.viper-cache/tts` (render ulang tanpa biaya bila naskah sama).
- Kuota habis (HTTP 429): dengan `ttsFallback: true` seluruh narasi memakai suara offline macOS (Damayanti) agar suara tetap konsisten, dan `warnings` menjelaskannya. Untuk video final, render ulang setelah kuota pulih atau aktifkan billing di Google AI Studio. Dengan `ttsFallback: false` skill gagal dengan pesan jelas.

## Render di GitHub Actions
- Default bila `VIPER_VIDEO_RENDER_REPO` di-set (sekarang: repo privat render runner). Laptop hanya membuat narasi, frame, dan subtitle (beberapa detik); encoding ffmpeg berjalan di runner GitHub, jadi laptop tetap ringan selama render.
- Alur: bundle (frame, cue, narasi, `plan.json`, skrip render) diunggah sebagai pre-release sementara di repo privat itu → workflow `Render video` dijalankan → `video.mp4`/`.jpg` diunduh → release dan tag dihapus (juga bila gagal). Tidak ada file biner di history git dan tidak ada secret di GitHub (TTS dilakukan di laptop).
- Kembalian berisi `renderedOn: "github"`, `githubRun` (tautan log) dan `remoteSeconds`. Bila gagal, buka `githubRun` untuk lognya; render ulang dengan `renderOn: "local"` bila mendesak.
- Waktu: 1080p 6 scene ≈ 2–3 menit total (termasuk antre runner dan instal ffmpeg ±40 detik). Runner repo privat 2 vCPU, jadi 4K lebih lambat daripada laptop; pakai lokal untuk 4K yang mendesak.
- Repo lain: `githubRepo: "owner/nama"` (wajib privat; workflow ada di `skills/video-producer/github/render-video.yml`, pasang di branch default).
- Butuh `gh` CLI yang sudah login dengan scope `repo` dan `workflow`. Menit Actions repo privat memakai kuota akun GitHub (paket gratis 2.000 menit/bulan).

## Standar kualitas (jangan diturunkan)
- Teks di layar ≤ 12 kata per poin, ≤ 6 poin per kartu; angka besar hanya 1–3 per kartu.
- Subtitle maksimal 2 baris, dipotong per kalimat/frasa, di atas area aman bawah.
- Gerakan kamera hanya pada foto (`cover`); grafik dan teks diam agar terbaca.
- Musik hanya dari file berlisensi milik pengguna; jangan mengunduh musik tanpa izin. Musik otomatis di-duck saat narasi.
- 60 fps hanya bila diminta (file 2× lebih besar, tidak lebih tajam untuk kartu statis).

## Catatan teknis
- Bukan editor footage: klip video sumber tidak dipotong/disusun; gunakan stills atau screenshot.
- Gemini TTS membutuhkan internet; isi naskah dikirim ke Google. Untuk naskah rahasia, minta persetujuan pengguna atau pakai `ttsFallback` dengan suara offline.
- Render 4K memakan CPU beberapa menit; jalankan sebagai job bila >30 scene.
