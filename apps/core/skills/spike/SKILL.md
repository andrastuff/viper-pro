---
name: spike
description: "Eksperimen sekali pakai untuk memvalidasi ide/kelayakan sebelum membangun sungguhan: pecah jadi pertanyaan, bangun prototipe kecil, beri verdict."
version: 2.0.0
tags: ["spike", "prototype", "feasibility", "planning"]
---

# spike SOP

# Spike

Gunakan saat pengguna ingin MENCOBA ide sebelum berkomitmen: "apakah X mungkin?", "bandingkan A vs B", "prototipe cepat", "sebelum kita pilih Y". Spike itu sekali pakai; buang setelah menjawab pertanyaannya.

## Jangan dipakai bila
- Jawabannya ada di dokumentasi atau kode: cukup riset, jangan bangun.
- Ini jalur produksi: pakai perencanaan biasa (progress_update + implementasi).
- Ide sudah tervalidasi: langsung implementasi.

## Alur: pecah -> riset -> bangun -> verdict
1. **Pecah** ide jadi 2-5 pertanyaan kelayakan independen. Tabel: # | spike | Given/When/Then | risiko. Urutkan dari risiko tertinggi (yang paling mungkin membunuh ide dijalankan dulu). Pertanyaan bagus: spesifik dengan keluaran yang bisa diamati. Buruk: terlalu luas atau "baca dokumen X".
2. **Selaraskan** (bila >1 spike): tampilkan tabel, tanya urutan/pengurangan sebelum menulis kode.
3. **Riset singkat** per spike: 2-3 kalimat tujuan dan risiko; bila ada pilihan nyata, bandingkan pendekatan dan pilih satu (atau buat spike pembanding a/b).
4. **Bangun** prototipe MINIMAL di folder terpisah `spikes/NNN-nama/` (workspace). Jangan menyentuh kode produksi. Jalankan dan amati keluaran nyata (os_shell_exec / python_execute); jangan menebak hasil.
5. **Verdict** per spike: VALIDATED / PARTIAL / INVALIDATED + bukti (perintah, keluaran, angka) + temuan tak terduga + rekomendasi langkah berikutnya.

## Aturan
- Tidak ada verdict tanpa menjalankan sesuatu. Bila tidak bisa dijalankan, katakan "belum terbukti".
- Jangan memasang dependensi global; pakai python_environment_prepare untuk Python.
- Catat hasil ke progress_update (evidence[]). Hapus atau tandai spike yang sudah selesai.
- Ringkas: laporan akhir berupa tabel verdict, bukan log.

## Contoh
Permintaan: "Apakah kita bisa menjalankan transkripsi Whisper di laptop tanpa GPU untuk rapat 1 jam?"
| # | Spike | Given/When/Then | Risiko |
|---|---|---|---|
| 1 | Waktu transkripsi model `small` | Given audio 10 menit, when transkripsi CPU, then selesai < 15 menit | tinggi: bila lambat ide gagal |
| 2 | Akurasi nama Indonesia | Given 5 nama di audio, when transkripsi, then >= 4 benar | sedang |
Hasil: Spike 1 VALIDATED (6,2 menit, `time` di `spikes/001-whisper-small/run.log`); Spike 2 PARTIAL (3 dari 5); rekomendasi: pakai `small` + daftar istilah koreksi, uji `medium` pada rapat penting.

## Struktur folder spike
`spikes/NNN-nama/` berisi `README.md` (pertanyaan, hipotesis, cara menjalankan), kode minimal, dan `RESULT.md` (verdict, bukti, temuan tak terduga, keputusan: lanjut/ubah/batal).

## Batas waktu dan ukuran
Tetapkan anggaran sebelum mulai (mis. 30-60 menit per spike). Bila anggaran habis tanpa jawaban, verdict `PARTIAL` dengan apa yang masih tidak diketahui, bukan memperpanjang diam-diam.

## Mengakhiri spike
- Salin hanya pelajaran dan potongan kode yang benar-benar dipakai ke implementasi; jangan memigrasikan kode spike apa adanya.
- Hapus atau arsipkan folder spike; catat keputusan di `conversation-journal`.

## Skill terkait
`systematic-debugging`, `test-driven-development`, `codebase-inspection`, `conversation-journal`.
