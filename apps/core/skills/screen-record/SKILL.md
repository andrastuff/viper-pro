---
name: screen-record
description: "Rekam layar macOS dengan screencapture (video .mov berdurasi terbatas) dan ambil screenshot, simpan ke output/ lalu publikasikan dengan artifact_publish."
version: 2.0.0
tags: ["screen", "record", "screenshot", "macos", "media"]
---

# screen-record SOP

# Screen Record

Rekam video layar atau ambil screenshot di macOS memakai `screencapture` bawaan. Tidak butuh ffmpeg.

## Prasyarat
- macOS dengan `/usr/sbin/screencapture` (diperiksa dengan `which screencapture`).
- Terminal/proses Viper harus punya izin **Screen Recording** (System Settings > Privacy & Security). Tanpa izin, hasilnya bisa kosong atau hanya wallpaper. Jika file terlalu kecil atau layar hitam, minta pengguna memberi izin lalu ulangi.
- Rekam hanya atas permintaan pengguna. Layar bisa memuat data pribadi: beri tahu pengguna sebelum merekam dan jangan merekam saat ada jendela sensitif terbuka.

## Rekam video
1. Siapkan folder: `mkdir -p output/recordings`.
2. Rekam dengan batas durasi detik (wajib, jangan tanpa batas):
   `screencapture -x -V <detik> output/recordings/<nama>.mov`
   - `-V <detik>` merekam video selama N detik. `-x` mematikan suara kamera.
   - Tambahkan `-G <id>` hanya jika perlu audio dari perangkat tertentu.
3. Jalankan lewat `os_shell_exec` dengan `timeoutMs` lebih besar dari durasi (durasi + 15 detik).
4. Verifikasi: `ls -l` pada file. Ukuran 0 atau sangat kecil berarti gagal. Catat durasi dan ukuran.
5. Jika perlu mengonversi ke mp4 atau mengambil frame, cek `which ffmpeg`. Bila tidak ada, katakan terus terang dan serahkan `.mov` apa adanya.
6. Publikasikan dengan `artifact_publish`, lalu sebut nama file saja di jawaban.

## Screenshot
- Seluruh layar: `screencapture -x output/recordings/<nama>.png`
- Jendela tertentu: `screencapture -x -l <windowId> file.png`
- Setelah selesai, buka gambar atau baca ukuran file untuk memastikan hasilnya bukan hitam.

## Aturan
- Batasi durasi: default 10 detik, maksimum 60 detik kecuali pengguna meminta lebih.
- Beri nama file bermakna dengan tanggal, misalnya `demo-2026-11-27.mov`.
- Hapus rekaman uji sementara. Simpan hanya hasil yang diminta.
- Laporkan hanya hasil yang benar-benar dibuat: nama file, durasi, ukuran. Jangan mengklaim isi video tanpa memeriksanya (ambil frame bila ffmpeg tersedia).

## Pitfall
- `screencapture` di zsh tanpa izin Screen Recording tetap exit 0 tetapi isinya kosong. Exit code saja bukan bukti.
- Perekaman berjalan di latar proses: tunggu proses selesai sebelum membaca file.
- Jangan tulis path lokal atau URL unduhan di jawaban.


## Rules
- ffmpeg dan yt-dlp terpasang lewat Homebrew di /opt/homebrew/bin. Jika `which ffmpeg` kosong di shell, awali perintah dengan `export PATH=/opt/homebrew/bin:$PATH`. Ambil frame untuk verifikasi: `ffmpeg -loglevel error -y -ss 1 -i file.mov -frames:v 1 frame.png`. Frame PNG berukuran ratusan KB atau lebih menandakan layar benar terekam; PNG sangat kecil berarti layar kosong atau izin Screen Recording belum diberikan. Konversi ke mp4: `ffmpeg -i file.mov -c:v libx264 -pix_fmt yuv420p file.mp4`.

## Pitfalls
- Rekaman layar Retina besar (sekitar 2940x1912, 6,7 Mbps, 1,7 MB per 2 detik): batasi durasi atau perkecil dengan `-vf scale=1280:-2` sebelum dipublikasikan.

## Contoh
Permintaan: "Rekam layar 15 detik untuk demo".
1. Beri tahu: "Saya akan merekam seluruh layar 15 detik; pastikan tidak ada jendela sensitif terbuka."
2. `mkdir -p output/recordings` lalu `screencapture -x -V 15 output/recordings/demo-2026-11-29.mov` dengan `timeoutMs` 30000.
3. `ls -l`: 4,2 MB -> wajar. Bila <50 KB, kemungkinan izin Screen Recording belum aktif: minta pengguna mengaktifkan, jangan ulangi.
4. Bila `ffmpeg` ada, ambil satu frame untuk memastikan isi bukan layar hitam; bila tidak, katakan "isi belum diperiksa".
5. `artifact_publish`; laporkan nama berkas, durasi, ukuran.

## Kasus tepi
- Beberapa layar: rekam layar utama; tanyakan bila perlu layar lain.
- Audio sistem tidak direkam secara default; bila diminta, jelaskan keterbatasannya.
- Rekaman >60 detik: tawarkan memecah menjadi beberapa klip.
- Berkas sangat besar: sarankan konversi bila `ffmpeg` tersedia; jangan mengirim berkas besar lewat saluran yang terbatas.

## Skill terkait
`ui-visual-qa`, `desktop-capture-readonly`, `computer-use`.
