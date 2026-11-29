---
name: document-inbox-processor
description: Proses dokumen baru yang dicatat FolderWatcher (watch-inbox.jsonl) - ekstrak data invoice/KTP/NPWP/rekening koran ke Excel, usulkan nama dan folder arsip, lalu pindahkan hanya setelah disetujui.
version: 1.0.0
tags: [documents, inbox, invoice, excel, arsip]
---

# Document Inbox Processor

Pakai saat pengguna bilang "proses dokumen baru", "cek inbox dokumen", atau saat briefing pagi menemukan entri baru.

## Alur
1. Baca `state/watch-inbox.jsonl` di folder profil aktif (satu JSON per baris: path, name, kind, sha256, detectedAt). Jika kosong, katakan tidak ada dokumen baru.
2. Per entri, verifikasi file masih ada dan hash sama; lewati yang berubah.
3. Ekstrak sesuai `kind` (OCR bila scan): invoice (vendor, nomor, tanggal, jatuh tempo, DPP, PPN, total), KTP/NPWP (nama, nomor), rekening koran (lanjut ke skill `finance-cashflow-cfo`), kontrak (para pihak, masa berlaku, ringkasan), cv (lanjut ke `hr-recruitment-screener`).
4. Tulis hasil ke `output/inbox-<tanggal>.xlsx` (satu baris per dokumen, kolom `Perlu_Review` untuk angka yang tidak terbaca jelas) dan publikasikan dengan `artifact_publish`.
5. **Usulkan** nama baru `YYYY-MM-DD_<jenis>_<pihak>_<nomor>.<ext>` dan folder arsip per perusahaan/profil. Pindah/ubah nama file hanya setelah pengguna menyetujui daftar usulan; jangan menghapus berkas asli.
6. Tandai entri terproses dengan menulis `watch-inbox.processed.jsonl` (jangan mengedit file inbox).

## Aturan
- Dokumen identitas dan keuangan tetap lokal; jangan dikirim ke layanan luar.
- Dokumen yang tampak milik profil/perusahaan lain: tanyakan sebelum mengarsipkan.
