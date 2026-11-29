---
name: meeting-transcriber-local
description: Transkripsi audio/video rapat 100% lokal dengan faster-whisper (tanpa cloud) menjadi transkrip bertimestamp, lalu notulen, keputusan, dan tindakan lewat skill notulen. Memilih model sesuai akurasi dan waktu; tidak merekam, hanya mentranskrip berkas.
version: 2.0.0
tags: [meeting, transcription, whisper, audio, privacy, local]
---

# Meeting Transcriber (lokal)

## Kapan dipakai
Pengguna punya rekaman rapat atau voice note (m4a, mp3, wav, mp4, webm, ogg, flac, aac, mov, mkv) dan ingin transkrip atau notulen. Audio tidak dikirim ke layanan mana pun; hanya model Whisper yang diunduh sekali dari Hugging Face saat pertama dipakai (setelah itu offline).

## Aturan keras
- **Hanya mentranskrip berkas yang diberikan.** Skill ini tidak merekam. Rekam rapat hanya dengan persetujuan semua peserta; ingatkan pengguna bila rapat melibatkan pihak luar.
- Berkas harus berada di workspace (jalur di luar workspace, symlink keluar, dan tipe file lain ditolak). Salin dulu ke `input/` bila perlu.
- Transkrip bisa memuat informasi sensitif (gaji, kontrak, kesehatan): simpan lokal dan jangan menempel keseluruhannya ke chat/grup.

## Parameter (`tool.json`)
- `audioFile` (wajib): jalur relatif workspace.
- `model`: `tiny` | `base` | `small` (default) | `medium` | `large-v3`.
- `language`: `id` (default), `auto`, atau kode dua huruf (`en`, `ms`, ...).
- `outputDir`: default `output/transcripts`.

## Memilih model
| Kebutuhan | Model | Catatan |
|---|---|---|
| Cek cepat/draf kasar | `tiny`/`base` | cepat, salah dengar nama dan istilah |
| Rapat biasa, bahasa Indonesia | `small` | keseimbangan; titik mulai yang disarankan |
| Istilah teknis, aksen kuat, audio buruk | `medium` | lebih lambat, RAM lebih besar |
| Hasil terbaik, rapat penting | `large-v3` | paling lambat; unduhan besar pertama kali |
Perkiraan waktu: kira-kira beberapa kali durasi audio di CPU untuk model besar; beri tahu pengguna sebelum rekaman panjang (>1 jam) dan mulai dengan `small`. Jalankan sebagai job latar (`job_start`) untuk rekaman panjang.

## Alur
1. Pastikan berkas ada dan formatnya didukung; tanyakan bahasa bila rapat campuran (pakai `auto` bila ragu).
2. Jalankan skill (`skill_execute`) dengan `audioFile`, `model`, `language`.
3. Hasil: `output/transcripts/<nama>.md` (bertimestamp per segmen) dan `.json` (segmen dan metadata). Cek `segments`, `durationSeconds`, dan `preview` yang dikembalikan.
4. **Kualitas:** baca pratinjau dan beberapa segmen acak. Nama orang dan istilah sering salah dengar ("Budi" menjadi "beauty"); minta pengguna memberi daftar nama dan istilah, lalu koreksi di notulen (bukan mengubah transkrip mentah) dan tandai `[tidak jelas]`.
5. Teruskan ke `meeting-notes-to-followup` untuk keputusan, tindakan (tugas, PIC, tenggat), dan draf tindak lanjut. Jangan mengarang PIC atau tenggat.
6. Publikasikan `.md` dengan `artifact_publish` bila diminta.

## Batas
- Tidak ada pemisahan pembicara (diarization): PIC disimpulkan dari isi ucapan, bukan suara. Beri tahu pengguna.
- Whisper dapat "berhalusinasi" pada bagian hening atau musik; segmen janggal ditandai.
- Dependensi dari `requirements.lock` (Python Viper, versi `av` terkunci). Eksekusi skill adalah proses native yang disetujui, bukan sandbox container.

## Kasus tepi
- Berkas video: hanya audio yang dipakai; ukuran besar memakan waktu baca.
- Audio berisi dua bahasa: gunakan `auto`, dan periksa bagian yang berpindah bahasa.
- Galat `error` di JSON: tampilkan pesan singkat (file tidak ada, tipe tidak didukung, di luar workspace) dan saran perbaikan.

## Skill terkait
`meeting-notes-to-followup`, `reminder-and-followup-tracker`, `document-to-action-items`.
