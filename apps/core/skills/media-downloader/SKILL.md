---
name: media-downloader
description: "Inspect, extract metadata, download video/audio, and extract frames from TikTok, YouTube, Instagram, X/Twitter, and web media links using yt-dlp and ffmpeg."
version: 1.0.0
tags: [video, audio, tiktok, youtube, instagram, twitter, download, yt-dlp, ffmpeg, media]
parameters:
  type: object
  properties: {}
---

# Media Downloader & Video Inspector Skill

Gunakan skill ini ketika pengguna memberikan link video atau postingan media sosial (TikTok, YouTube, Instagram, X/Twitter, Facebook, Vimeo, Reddit, SoundCloud, dll) dan ingin mengunduh, menganalisis, merangkum, atau memproses video/audionya.

> **PENTING**: Host lokal sudah dilengkapi dengan alat `yt-dlp` (tersedia di `/opt/homebrew/bin/yt-dlp` atau langsung `yt-dlp`) dan `ffmpeg`. JANGAN PERNAH menolak link video atau meminta pengguna mengunduh videonya secara manual!

---

## 1. Inspeksi Metadata Cepat (Tanpa Mengunduh Video Penuh)

Untuk mengetahui judul, durasi, uploader, dan resolusi dalam hitungan detik tanpa memakan bandwidth:

```bash
yt-dlp --print "%(title)s | %(duration)s s | %(uploader)s | %(resolution)s" "<URL>"
```

Atau untuk mengekstrak seluruh metadata JSON (termasuk thumbnail dan deskripsi teks):

```bash
yt-dlp --dump-json --no-warnings "<URL>"
```

---

## 2. Mengunduh Video ke Workspace (`output/`)

Unduh video dengan format terbaik (MP4) ke folder `output/` di workspace:

```bash
yt-dlp -f "best[ext=mp4]/best" -o "output/%(title).50s_%(id)s.%(ext)s" "<URL>"
```

Khusus **TikTok** (otomatis tanpa watermark jika tersedia di stream CDN):

```bash
yt-dlp -o "output/tiktok_%(id)s.%(ext)s" "<URL>"
```

---

## 3. Ekstraksi Audio / Musik Saja (MP3 / WAV)

Jika pengguna hanya memerlukan suara, lagu, pidato, atau transkrip audio dari video:

```bash
yt-dlp -x --audio-format mp3 -o "output/%(title).50s.%(ext)s" "<URL>"
```

---

## 4. Ekstraksi Frame Gambar dari Video (Untuk Analisis Wajah / Frame-by-Frame)

Jika pengguna ingin menganalisis frame tertentu, mengganti wajah (face swap), atau melakukan deteksi objek pada video:

```bash
# Ambil 1 frame setiap 1 detik
ffmpeg -i "output/tiktok_xxx.mp4" -vf "fps=1" "output/frame_%03d.png"

# Ambil frame persis di detik ke-5
ffmpeg -ss 00:00:05 -i "output/tiktok_xxx.mp4" -vframes 1 "output/keyframe_5s.png"
```

---

## 5. Hubungan dengan Foto Referensi dari Pengguna

Jika pengguna mengunggah foto wajah atau gambar referensi di chat, file tersebut otomatis tersimpan di folder `input/` workspace (misalnya `input/foto_user.jpg`).

1. Gunakan file referensi dari `input/<nama_file>`
2. Gabungkan dengan video yang diunduh ke `output/<nama_video>.mp4`
3. Lakukan pemrosesan melalui skrip Python atau model yang dituju (misal: Wan Animate, ReActor, OpenCV, dsb).

---

## 6. Menganalisis & Mendeskripsikan Isi Video (Video Description & Understanding)

Ketika pengguna mengunggah video (`input/*.mp4`) atau memberikan tautan video dan meminta untuk **mendeskripsikan isi video**:

1. **Inspeksi Durasi & Resolusi**:
   ```bash
   ffmpeg -i "input/<video_file>" 2>&1 | grep -E "Duration|Stream #0:0"
   ```
2. **Ekstrak Sample Frame Adegan Kunci (Keyframes)**:
   Ambil 4 - 8 frame mewakili alur cerita video ke folder `output/frames/`:
   ```bash
   mkdir -p output/frames
   # Ekstrak 1 frame setiap 2-3 detik
   ffmpeg -i "input/<video_file>" -vf "fps=1/2,scale=720:-1" "output/frames/frame_%03d.jpg"
   ```
3. **Ekstrak & Dengarkan Audio / Dialog (Bila Ada Suara)**:
   ```bash
   ffmpeg -i "input/<video_file>" -vn -acodec mp3 "output/audio.mp3"
   ```
4. **Susun Deskripsi Video Lengkap**:
   - **Ringkasan Inti**: Deskripsikan subjek utama, aktivitas, dan konteks kejadian.
   - **Garis Waktu & Adegan (Timeline)**: Sebutkan adegan pembuka, aksi utama, dan penutup.
   - **Teks / Grafis di Layar**: Sebutkan teks atau tulisan yang tampak pada video.
   - **Suasana & Audio**: Nada percakapan atau musik pengiring.

