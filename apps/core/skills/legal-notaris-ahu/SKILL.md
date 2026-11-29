---
name: legal-notaris-ahu
description: Siapkan paket berkas pendirian atau perubahan PT, CV, dan yayasan untuk notaris, AHU (Kemenkumham), dan OSS - ekstrak data dari KTP/NPWP/akta, isi workbook data pendiri, struktur modal, KBLI, checklist berkas, dan draf surat pengantar. Menyiapkan saja; tidak mengajukan atau menandatangani.
version: 2.0.0
tags: [legal, notaris, ahu, oss, pt, cv, excel, administrasi]
---

# Legal Notaris & AHU Packager

Lanjutan dari `proactive-doc-packager`, khusus pendirian dan perubahan badan usaha. Skill ini **menyiapkan berkas dan data**. Penandatanganan, pengajuan SABH/AHU, dan pengesahan dilakukan notaris dan pihak berwenang.

## Kapan dipakai
Pendirian PT/CV/yayasan/PT perorangan; perubahan akta (nama, alamat, KBLI, modal, pengurus, saham); pembuatan NIB di OSS; permintaan "apa saja berkas yang diperlukan".

## Aturan keras
- Persyaratan hukum (modal, KBLI, format, biaya) berubah dan berbeda antarjenis badan. Setiap angka atau persyaratan spesifik ditandai `(verifikasi)` dan dikonfirmasi ke notaris atau sumber resmi (ahu.go.id, oss.go.id). Jangan mengarang nomor pasal atau tarif.
- Data identitas (NIK, NPWP, alamat) hanya ditulis ke berkas output lokal; jangan dikirim ke layanan luar atau ditempel di chat selain yang perlu.
- Jangan mengirim berkas ke notaris atau pihak luar, dan jangan mengisi portal pemerintah atas nama pengguna, tanpa persetujuan eksplisit.
- Skill ini bukan nasihat hukum: tutup dengan daftar hal yang harus dikonfirmasi notaris.

## Langkah 1: tentukan layanan dan profil
Tanyakan satu kali bila tidak jelas: jenis badan (PT, PT perorangan/UMK, CV, yayasan, koperasi), pendirian atau perubahan, jumlah pendiri, kegiatan usaha, dan alamat/domisili. Untuk perubahan, minta akta pendirian/perubahan terakhir dan SK pengesahannya.

## Langkah 2: kumpulkan berkas yang sudah ada
`os_directory_list` dan `os_grep` terarah di folder bisnis yang disebut pengguna untuk KTP, NPWP, KK, akta lama, SK, NIB, dan bukti domisili. Jangan membaca di luar folder yang disebut. Catat tiap berkas: jenis, pemilik, nama file, tanggal, dan keterbacaan.

## Langkah 3: ekstrak dan validasi data
Untuk tiap pendiri/pengurus: nama sesuai KTP, NIK, NPWP, tempat/tanggal lahir, alamat, kewarganegaraan, jabatan, jumlah dan persentase saham. Gunakan OCR bila berkas gambar/scan dan tandai hasil OCR yang meragukan `[perlu dicek]`.
Validasi:
- NIK 16 digit; NPWP sesuai format; nama sama persis di KTP, NPWP, dan data lain (perbedaan ejaan ditandai).
- Total persentase saham = 100%; nominal saham x jumlah = modal ditempatkan.
- Modal disetor tidak kurang dari bagian modal dasar yang diwajibkan `(verifikasi)`; modal dasar dan batas minimum menurut jenis badan `(verifikasi)`.
- Susunan direksi dan komisaris memenuhi syarat jumlah dan jabatan menurut jenis badan `(verifikasi)`.

## Langkah 4: buat workbook `output/paket-<jenis>-<nama-usaha>.xlsx`
- `Data_Pendiri`: satu baris per orang; sel terisi otomatis dari berkas, sel kosong disorot kuning lembut sebagai "wajib dilengkapi".
- `Struktur_Modal`: modal dasar, ditempatkan, disetor, nominal per saham, saham per orang, persentase (rumus hidup), dan pemeriksaan otomatis (total 100%, rasio modal disetor).
- `Pengurus`: direksi, komisaris, masa jabatan.
- `KBLI`: kode, uraian, risiko usaha (rendah/menengah/tinggi), dan perizinan yang mungkin diperlukan `(verifikasi di OSS)`.
- `Nama_Usaha`: tiga opsi nama dan catatan ketersediaan yang harus dicek notaris.
- `Checklist_Berkas`: dokumen wajib, status (`Tersedia & Terlampir` / `Perlu Dilengkapi` / `Perlu Diperbarui`), nama file, dan catatan.
- `Perlu_Konfirmasi`: butir yang harus dijawab pengguna atau notaris.

## Langkah 5: dokumen pendamping
`output/surat-pengantar-notaris.docx` (skill `office-docs`): identitas pemohon, jenis layanan, ringkasan data, daftar lampiran, dan permintaan konfirmasi biaya serta jadwal. Draf saja.

## Langkah 6: serahkan
`artifact_publish` untuk semua hasil. Ringkas: apa yang terisi otomatis, apa yang kosong, perbedaan data antarberkas, dan butir yang harus dikonfirmasi notaris. Tawarkan pengingat tenggat (mis. masa berlaku dokumen) lewat `reminder-and-followup-tracker`.

## Kasus tepi
- Berkas kedaluwarsa atau buram: tandai perlu diperbarui, jangan dipakai sebagai data pasti.
- Pendiri WNA atau badan hukum sebagai pemegang saham: persyaratan berbeda; tandai dan minta arahan notaris.
- Perubahan yang memicu persetujuan lain (pengurus, alamat, KBLI): daftarkan dokumen tambahan yang lazim dan tandai `(verifikasi)`.

## Skill terkait
`proactive-doc-packager`, `document-inbox-processor`, `document-to-action-items`, `tax-compliance-id`.
