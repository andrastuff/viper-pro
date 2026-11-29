---
name: proactive-doc-packager
description: Paketkan dokumen & lampiran secara proaktif untuk kebutuhan legal, bisnis, HR, pajak, atau administrasi (otomatis cari & lampirkan file yang ada + buatkan file Excel/Docs siap isi).
version: 2.0.0
tags:
  - documents
  - excel
  - legal
  - administration
  - automation
---

# Proactive Document & Form Packager

Gunakan skill ini setiap kali pengguna menanyakan atau meminta **kelengkapan dokumen, formulir, pendaftaran, legalitas (Notaris/AHU/OSS/Kemenkumham), administrasi, pajak, atau paket berkas** untuk kebutuhan apa pun.

## Prinsip Kerja Wajib
1. **Jangan hanya memberi daftar teks.** Langsung bertindak proaktif menyiapkan paket berkas nyata di `output/`.
2. **Cari & lampirkan otomatis seluruh file yang sudah ada di workspace:**
   - Gunakan `os_grep` / `os_directory_list` secara terarah untuk menemukan berkas terkait (KTP, NPWP, KK, akta, sertifikat, surat, foto, spreadsheet) milik pihak yang disebut.
   - Publikasikan semua berkas relevan yang ditemukan via `artifact_publish` agar langsung muncul di lampiran pengguna.
3. **Inisiatif buat file formulir / isian siap pakai (`output/*.xlsx` dan/atau `.docx`/`.pdf`):**
   - Untuk kebutuhan pengisian data terstruktur (data pendiri/pengurus, komposisi saham, KBLI, checklist kelengkapan, form pengajuan): buat workbook Excel (`.xlsx`) rapi via `python_execute` (`openpyxl`) berisi:
     - **Sheet 1 (`Data_Pengisian` / `Form_Utama`)**: field yang sudah diketahui (Nama, NIK, NPWP, Alamat, TTL dari KTP/NPWP/file yang ditemukan) **langsung diisikan**, dan field yang belum ada (mis. Nama PT, KBLI, Modal Dasar/Disetor, Persentase Saham, Email, No. HP) diberi kolom isian kosong dengan styling jelas (highlight lembut untuk kolom yang wajib diisi user) serta catatan/validasi.
     - **Sheet 2 (`Checklist_Berkas`)**: daftar seluruh dokumen persyaratan, status (`Tersedia & Terlampir` vs `Perlu Dilengkapi`), dan nama file lampirannya.
   - Jika kebutuhan menuntut surat pengantar, draft perjanjian, atau formulir narasi: buatkan juga file `.docx` / `.pdf` (gunakan skill `office-docs` / `python-docx`).
4. **Publikasikan semua hasil sebelum menjawab:**
   - Panggil `artifact_publish` untuk file Excel/Docs baru yang dibuat DAN file pendukung yang ditemukan.
   - Dalam jawaban akhir, jelaskan ringkas apa yang sudah otomatis terisi, apa yang sudah dilampirkan, dan kolom mana yang tinggal dilengkapi pengguna.

## Kapan dipakai dan alur ringkas
Dipakai untuk paket berkas umum (pajak, HR, administrasi, formulir). Untuk pendirian/perubahan badan usaha gunakan `legal-notaris-ahu`; untuk dokumen masuk gunakan `document-inbox-processor`.
1. Pahami tujuan paket dan penerimanya (instansi, bank, vendor).
2. Cari berkas yang ada di workspace secara terarah; catat jenis, pemilik, tanggal, keterbacaan.
3. Buat workbook isian (`Data_Pengisian`, `Checklist_Berkas`, `Perlu_Konfirmasi`) dan dokumen pendamping bila perlu.
4. Publikasikan semuanya dan ringkas: terisi otomatis, terlampir, dan masih kosong.

## Verifikasi
- [ ] Setiap data yang terisi punya sumber berkas.
- [ ] Tidak ada data identitas di luar berkas output lokal.
- [ ] Kolom wajib yang kosong disorot dan dijelaskan.

## Aturan tambahan
Persyaratan formal (jumlah salinan, materai, legalisir) bergantung pada instansi dan berubah; tandai `(verifikasi)` dan jangan menyatakannya pasti. Mengirim berkas ke pihak luar hanya setelah persetujuan.
