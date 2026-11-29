---
name: legal-notaris-ahu
description: Siapkan paket berkas pendirian/perubahan PT, CV, atau yayasan untuk notaris & AHU (Kemenkumham/OSS) - ekstrak data dari KTP/NPWP/akta, isi workbook Excel data pendiri, checklist berkas, dan draft surat pengantar.
version: 1.0.0
tags: [legal, notaris, ahu, oss, pt, cv, excel, administrasi]
---

# Legal Notaris & AHU Packager

Lanjutan dari `proactive-doc-packager`, khusus pendirian PT/CV/yayasan dan perubahan akta. Pakai saat pengguna menyebut: pendirian PT/CV, perubahan akta, AHU, SABH, OSS/NIB, NPWP badan, SK Kemenkumham, KBLI, modal dasar/disetor, susunan pengurus/pemegang saham.

## Alur Kerja
1. **Tentukan jenis layanan:** pendirian PT / CV / Yayasan, atau perubahan (alamat, KBLI, modal, pengurus, saham). Jika tidak jelas, tanyakan satu kali saja.
2. **Kumpulkan berkas yang sudah ada:** `os_grep` / `os_directory_list` di folder bisnis untuk KTP, NPWP, KK, akta lama, SK, NIB, bukti domisili. Jangan membaca file di luar folder yang disebut pengguna.
3. **Ekstrak data** (OCR bila gambar/PDF scan) ke field: nama, NIK, NPWP, alamat, TTL, jabatan, jumlah & persentase saham.
4. **Buat `output/paket-<jenis>-<nama-usaha>.xlsx`** via `python_execute` (`openpyxl`):
   - `Data_Pendiri`: satu baris per pendiri/pengurus; sel terisi otomatis, sel kosong diberi highlight kuning lembut.
   - `Struktur_Modal`: modal dasar, modal ditempatkan/disetor, saham per orang. Validasi: total persentase = 100%, modal disetor >= 25% modal dasar, nominal sesuai ketentuan terkini.
   - `KBLI`: kode dan uraian kegiatan usaha (tandai yang perlu diverifikasi di OSS).
   - `Checklist_Berkas`: dokumen wajib, status (`Tersedia & Terlampir` / `Perlu Dilengkapi`), nama file.
5. **Draft `output/surat-pengantar-notaris.docx`** (skill `office-docs`) berisi ringkasan permohonan dan daftar lampiran.
6. **Publikasikan** semua hasil dengan `artifact_publish`, lalu ringkas: apa yang terisi otomatis, apa yang masih kosong.

## Aturan
- Persyaratan hukum (modal minimum, KBLI, format SABH) berubah; untuk angka/ketentuan spesifik, verifikasi lewat web atau tandai "perlu konfirmasi notaris". Jangan mengarang nomor pasal.
- Data identitas (NIK, NPWP) hanya ditulis ke file output lokal; jangan dikirim ke layanan luar.
- Dilarang mengirim berkas ke notaris/pihak luar tanpa persetujuan 1-tap pengguna.
- Kamu bukan pengganti notaris: tutup jawaban dengan daftar hal yang harus dikonfirmasi notaris.
