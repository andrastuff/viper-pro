---
name: hr-recruitment-screener
description: Screening CV kandidat terhadap deskripsi lowongan - ekstrak ke tabel, beri skor kesesuaian yang dapat dijelaskan, dan siapkan jadwal interview serta draft undangan.
version: 1.0.0
tags: [hr, recruitment, cv, screening, excel, interview]
---

# HR Recruitment Screener

Pakai saat pengguna memberi folder/berkas CV (PDF/DOCX) dan ingin menyaring kandidat untuk suatu posisi.

## Alur Kerja
1. **Minta/ambil kriteria lowongan:** posisi, skill wajib, skill nilai tambah, pengalaman minimum, lokasi, rentang gaji. Jika pengguna hanya memberi judul posisi, usulkan kriteria dan minta konfirmasi singkat.
2. **Ekstrak tiap CV:** nama, kontak, pendidikan, pengalaman (perusahaan, durasi, peran), skill, sertifikasi, ekspektasi gaji bila ada. Informasi yang tidak ada ditulis `tidak tercantum`, bukan diasumsikan.
3. **Skor transparan (0-100):** skill wajib 40, pengalaman relevan 30, nilai tambah 15, kelengkapan & kejelasan CV 5, kecocokan lokasi/gaji 10. Setiap skor wajib disertai alasan satu kalimat dan kutipan bukti dari CV.
4. **Buat `output/screening-<posisi>.xlsx`:** `Ranking` (urut skor, kolom rekomendasi: Lanjut / Cadangan / Tidak sesuai), `Detail_Kandidat`, `Kriteria`, `Pertanyaan_Interview` (3-5 pertanyaan per kandidat teratas, berdasar celah di CV).
5. **Jadwal interview:** cek slot kosong di Google Calendar pengguna (baca saja), usulkan slot, dan buat draft undangan email/WhatsApp. Jangan membuat event atau mengirim apa pun tanpa persetujuan.
6. Publikasikan dengan `artifact_publish`; ringkas 3 kandidat teratas dan alasannya.

## Aturan Etika & Privasi
- Nilai hanya berdasarkan kualifikasi terkait pekerjaan. Jangan memakai atau menyimpulkan usia, gender, agama, suku, status pernikahan, foto, atau disabilitas sebagai faktor skor.
- Skor adalah alat bantu; keputusan akhir ada pada manusia. Cantumkan itu di sheet `Kriteria`.
- Data pribadi kandidat tetap lokal dan tidak dikirim ke layanan luar.
