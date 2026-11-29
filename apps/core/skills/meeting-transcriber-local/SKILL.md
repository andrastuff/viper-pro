---
name: meeting-transcriber-local
description: Transkripsi audio/video rapat 100% lokal dengan faster-whisper (tanpa cloud), hasilnya transkrip bertimestamp yang lalu diubah jadi notulen, action items, PIC, dan deadline.
version: 1.0.0
tags: [meeting, transcription, whisper, audio, privacy, local]
---

# Meeting Transcriber (lokal)

Pakai saat pengguna punya rekaman rapat (m4a, mp3, wav, mp4, webm) dan ingin transkrip/notulen. Audio tidak dikirim ke layanan mana pun; hanya model Whisper yang diunduh sekali dari Hugging Face saat pertama dipakai (setelah itu offline).

## Alur
1. Pastikan file ada di workspace (mis. `input/rapat.m4a`). Rekaman di luar workspace: minta pengguna menyalinnya dulu.
2. Baca `tool.json`, lalu jalankan skill dengan `audioFile`. Pilih `model`: `tiny`/`base` (cepat, akurasi dasar), `small` (default, seimbang), `medium`/`large-v3` (akurat, butuh RAM dan waktu). Bahasa default `id`; isi `auto` untuk deteksi otomatis atau bahasa lain.
3. Hasil: `output/transcripts/<nama>.md` (bertimestamp) dan `.json` (segmen). Publikasikan `.md` dengan `artifact_publish`.
4. Lanjutkan dengan skill `meeting-notes-to-followup` pada transkrip itu: keputusan, action items (tugas | PIC | deadline), blocker. Jangan mengarang PIC atau deadline yang tidak disebut; tandai bagian transkrip yang tidak jelas (`[tidak jelas]`).
5. Tawarkan draft follow-up WhatsApp/email, tetapi jangan kirim sebelum pengguna menyetujui isi dan penerimanya.

## Batas
- Tidak ada pemisahan pembicara (diarization); PIC disimpulkan dari isi ucapan, bukan suara.
- Rekaman panjang (>1 jam) di model besar bisa memakan waktu lama; sarankan `small` dahulu.
- Hanya rekam rapat dengan persetujuan peserta. Skill ini tidak merekam, hanya mentranskrip file yang diberikan.
- Dependensi dari `requirements.lock` (Pro's Python). Eksekusi skill adalah proses native yang disetujui, bukan sandbox container.
