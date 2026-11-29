---
name: spike
description: "Eksperimen sekali pakai untuk memvalidasi ide/kelayakan sebelum membangun sungguhan: pecah jadi pertanyaan, bangun prototipe kecil, beri verdict."
version: 1.0.0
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
