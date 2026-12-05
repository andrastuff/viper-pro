---
name: media-downloader
description: "Inspect, extract metadata, download video/audio, and extract frames from TikTok, YouTube, Instagram, X/Twitter, and web media links using yt-dlp and ffmpeg."
version: 1.1.0
tags: [video, audio, tiktok, youtube, instagram, twitter, download, yt-dlp, ffmpeg, media]
parameters:
  type: object
  properties: {}
---

# Media Downloader & Video Inspector Skill

Gunakan skill ini ketika pengguna memberikan link video atau postingan media sosial (TikTok, YouTube, Instagram, X/Twitter, Facebook, Vimeo, Reddit, SoundCloud, dll) dan ingin mengunduh, menganalisis, merangkum, atau memproses video/audionya.

> **PENTING**: Host aktif adalah **Windows 11 native + PowerShell**. Alat yang tersedia (diverifikasi 2026-12-05): `yt-dlp` di `%LOCALAPPDATA%\Programs\yt-dlp\yt-dlp.exe` dan `ffmpeg`/`ffprobe` dari paket WinGet Gyan.FFmpeg. JANGAN menolak link video hanya karena ragu soal alat — verifikasi dulu dengan `& $yt --version`, lalu kerjakan. Jangan pernah mengarang hasil unduhan.
>
> Semua contoh di bawah memakai PowerShell. Jika `yt-dlp` tidak dikenali sebagai perintah (proses yang berjalan sebelum perubahan PATH), pakai path absolut seperti di Contoh 1.

---

## 1. Inspeksi Metadata Cepat (Tanpa Mengunduh Video Penuh)

Untuk mengetahui judul, durasi, uploader, dan resolusi dalam hitungan detik tanpa memakan bandwidth:

```powershell
$yt = Join-Path $env:LOCALAPPDATA 'Programs\yt-dlp\yt-dlp.exe'
& $yt --print "%(title)s | %(duration)s s | %(uploader)s | %(resolution)s" "<URL>"
```

Atau untuk mengekstrak seluruh metadata JSON (termasuk thumbnail dan deskripsi teks):

```powershell
& $yt --dump-json --no-warnings "<URL>"
```

Di PowerShell, `--dump-json` menghasilkan satu baris JSON panjang; alihkan ke file lalu olah dengan Python/`ConvertFrom-Json` bila perlu dibaca rapi.

---

## 2. Mengunduh Video ke Workspace (`output/`)

Unduh video dengan format terbaik (MP4) ke folder `output/` di workspace:

```powershell
& $yt -f "best[ext=mp4]/best" -o "output/%(title).50s_%(id)s.%(ext)s" "<URL>"
```

`ffmpeg` sudah ada di PATH, jadi penggabungan stream video+audio otomatis berjalan.

Khusus **TikTok** (otomatis tanpa watermark jika tersedia di stream CDN):

```powershell
& $yt -o "output/tiktok_%(id)s.%(ext)s" "<URL>"
```

---

## 3. Ekstraksi Audio / Musik Saja (MP3 / WAV)

Jika pengguna hanya memerlukan suara, lagu, pidato, atau transkrip audio dari video:

```powershell
& $yt -x --audio-format mp3 -o "output/%(title).50s.%(ext)s" "<URL>"
```

Butuh encoder LAME; pada build ffmpeg 9.1 ini `--audio-format mp3` bekerja normal (terverifikasi alat tersedia, bukan hasil unduhan).

---

## 4. Ekstraksi Frame Gambar dari Video (Untuk Analisis Wajah / Frame-by-Frame)

Jika pengguna ingin menganalisis frame tertentu, mengganti wajah (face swap), atau melakukan deteksi objek pada video:

```powershell
# Ambil 1 frame setiap 1 detik
ffmpeg -i "output\tiktok_xxx.mp4" -vf "fps=1" "output\frame_%03d.png"

# Ambil frame persis di detik ke-5
ffmpeg -ss 00:00:05 -i "output\tiktok_xxx.mp4" -vframes 1 "output\keyframe_5s.png"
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
   ```powershell
   ffprobe -v error -show_entries format=duration:stream=codec_type,width,height -of default=nw=1 "input\<video_file>"
   ```

   (Gunakan `ffprobe`, bukan `ffmpeg -i ... | grep` — `grep` tidak ada di PowerShell.)
2. **Ekstrak Sample Frame Adegan Kunci (Keyframes)**:
   Ambil 4 - 8 frame mewakili alur cerita video ke folder `output/frames/`:
   ```powershell
   New-Item -ItemType Directory -Force -Path output\frames | Out-Null
   # Ekstrak 1 frame setiap 2-3 detik
   ffmpeg -i "input\<video_file>" -vf "fps=1/2,scale=720:-1" "output\frames\frame_%03d.jpg"
   ```
3. **Ekstrak & Dengarkan Audio / Dialog (Bila Ada Suara)**:
   ```powershell
   ffmpeg -i "input\<video_file>" -vn -c:a libmp3lame -q:a 2 "output\audio.mp3"
   ```
4. **Susun Deskripsi Video Lengkap**:
   - **Ringkasan Inti**: Deskripsikan subjek utama, aktivitas, dan konteks kejadian.
   - **Garis Waktu & Adegan (Timeline)**: Sebutkan adegan pembuka, aksi utama, dan penutup.
   - **Teks / Grafis di Layar**: Sebutkan teks atau tulisan yang tampak pada video.
   - **Suasana & Audio**: Nada percakapan atau musik pengiring.



## Rules
- Skill ini multi-OS, tetapi host aktif adalah Windows 11 + PowerShell. JANGAN menulis atau memakai path macOS (`/opt/homebrew/...`) atau perintah bash/GNU (`grep`, `mkdir -p`) sebagai perintah utama; selalu sediakan padanan PowerShell. Path alat harus berasal dari hasil verifikasi, bukan dari ingatan.

## Pitfalls
- Pitfall terverifikasi (2026-12-05): baris lama skill ini mengklaim yt-dlp "tersedia di /opt/homebrew/bin/yt-dlp" — path itu TIDAK ada di host Windows ini, dan sebelumnya yt-dlp memang belum terpasang sama sekali sehingga langkah 1 skill langsung gagal. Kini yt-dlp ada di %LOCALAPPDATA%\Programs\yt-dlp\yt-dlp.exe dan folder itu sudah masuk PATH user, TAPI proses core Viper yang berjalan sebelum perubahan PATH belum memuatnya: `yt-dlp` tanpa path absolut bisa tidak dikenali. Pakai path absolut, atau restart core. Jangan mengklaim "sudah tersedia" tanpa menjalankan `yt-dlp --version` dulu.

## Procedure
## 0. Lingkungan nyata (WAJIB dibaca dulu)

Skill ini dipakai di **Windows 11 native (host `Andrastuff`), shell PowerShell** — bukan bash, bukan macOS. Verifikasi terakhir 2026-12-05:

| Alat | Lokasi terverifikasi | Catatan |
|---|---|---|
| `yt-dlp` | `%LOCALAPPDATA%\Programs\yt-dlp\yt-dlp.exe` (versi 2026.11.23) | sudah di PATH user; belum tentu terbaca proses yang sudah berjalan |
| `ffmpeg` / `ffprobe` | `C:\Users\ardia\AppData\Local\Microsoft\WinGet\Packages\Gyan.FFmpeg_...\bin` (9.1-full_build) | sudah di PATH |

Sebelum langkah apa pun, pastikan alatnya benar-benar ada:

```powershell
$yt = Join-Path $env:LOCALAPPDATA 'Programs\yt-dlp\yt-dlp.exe'
$yt --version
ffmpeg -version | Select-Object -First 1
```

Jika `--version` gagal, JANGAN lanjut dan jangan mengarang hasil: laporkan bahwa alatnya tidak tersedia. Kalau perlu pasang ulang, unduh rilis resmi + cocokkan SHA-256 dengan `SHA2-256SUMS`.

## Padanan perintah: bash -> PowerShell

Gunakan kolom PowerShell di host ini:

| Maksud | bash (macOS/Linux) | PowerShell (host ini) |
|---|---|---|
| Metadata | `yt-dlp --print "..."` | `& $yt --print "%(title)s | %(duration)s s | %(uploader)s | %(resolution)s" "<URL>"` |
| JSON penuh | `--dump-json` | `& $yt --dump-json --no-warnings "<URL>"` |
| Unduh MP4 | `-f "best[ext=mp4]/best" -o "output/..."` | `& $yt -f "best[ext=mp4]/best" -o "output/%(title).50s_%(id)s.%(ext)s" "<URL>"` |
| Audio MP3 | `-x --audio-format mp3` | `& $yt -x --audio-format mp3 -o "output/%(title).50s.%(ext)s" "<URL>"` |
| Buat folder | `mkdir -p output/frames` | `New-Item -ItemType Directory -Force -Path output\frames | Out-Null` |
| Baca durasi/resolusi | `ffmpeg -i x 2>&1 | grep -E "Duration|Stream"` | `ffprobe -v error -show_entries format=duration:stream=codec_type,width,height -of default=nw=1 "input\x.mp4"` |
| Ekstrak frame | `ffmpeg -i x -vf "fps=1" out_%03d.png` | `ffmpeg -i "input\x.mp4" -vf "fps=1" "output\frames\frame_%03d.png"` |

Catatan PowerShell: `grep` tidak ada (pakai `Select-String` atau `ffprobe`), `mkdir -p` tidak ada, dan `2>&1 |` pada `ffmpeg -i` menghasilkan noise — lebih bersih memakai `ffprobe`.

## Validasi sebelum melapor berhasil

1. `& $yt --version` keluar dengan exit 0.
2. Uji metadata pada URL nyata dengan `--skip-download` (jangan unduh video penuh hanya untuk menguji).
3. File hasil ada di `output\` dan ukurannya wajar (`Get-Item`).
4. Sebutkan path absolut yang dipakai bila PATH proses diragukan.