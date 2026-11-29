---
name: corporate-legal-packager
description: "Mengumpulkan dokumen identitas pendiri (KTP/NPWP), memetakan KBLI 2020, dan membuat formulir Excel siap isi untuk pendirian PT/CV di Indonesia."
version: 1.0.0
tags: [custom, autonomous]
---

# corporate-legal-packager SOP

# Corporate Legal Packager (Pendirian PT / CV Indonesia)

Tujuan: menyiapkan paket dokumen lengkap untuk pendirian badan usaha (PT atau CV) di Indonesia, mulai dari pengumpulan berkas identitas pendiri hingga pembuatan formulir Excel siap serah ke notaris.

## Alur Kerja
1. **Pencarian Dokumen Pendiri:**
   - Cari file KTP, NPWP, dan KK para pendiri di workspace, direktori lokal terkait, atau Google Drive (`drive_search`).
   - Jika berupa gambar/scan, ekstrak data penting (NIK, NPWP, KPP, TTL, alamat KTP) menggunakan OCR lokal (mis. Swift Vision `VNRecognizeTextRequest` di macOS) tanpa mengarang data.
2. **Penyusunan Paket di `output/`:**
   - Salin file identitas yang ditemukan ke `output/` dengan penamaan rapi (mis. `KTP_<Nama>.jpg`, `NPWP_<Nama>.jpeg`).
   - Buat workbook Excel `output/Formulir_Kelengkapan_Pendirian_PT.xlsx` (via `openpyxl`) berisi 3 sheet:
     1. `Data Pendiri & Pengurus`: tabel identitas terisi otomatis + kolom jabatan & porsi saham.
     2. `Checklist Syarat PT`: status kelengkapan berkas (LENGKAP vs PERLU DITENTUKAN).
     3. `Draft Rencana PT`: opsi 3 nama PT (min. 3 kata bahasa Indonesia), domisili/VO, kode KBLI 2020, modal dasar & disetor (min. 25%), serta kontak resmi OSS RBA & Coretax.
3. **Publikasi & Pengiriman:**
   - Panggil `artifact_publish` untuk semua file di `output/` sebelum menjawab.
   - Jika pengguna meminta dikirim ke WhatsApp, ikuti SOP `whatsapp-send-approved` (tampilkan daftar penerima, teks, dan daftar file untuk persetujuan sebelum memanggil `/send` dan `/send-media`).

## Batasan
- Jangan mengarang NIK, nomor NPWP, atau alamat; selalu verifikasi dari dokumen asli.
- Jangan mengirim dokumen sensitif (KTP/NPWP) ke pihak mana pun tanpa persetujuan eksplisit pengguna.
