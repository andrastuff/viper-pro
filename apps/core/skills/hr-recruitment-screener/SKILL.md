---
name: hr-recruitment-screener
description: Screening CV kandidat terhadap deskripsi lowongan - ekstrak ke tabel, beri skor kesesuaian yang dapat dijelaskan dengan bukti dari CV, siapkan pertanyaan interview, dan draf jadwal/undangan. Hanya berdasar kualifikasi terkait pekerjaan; keputusan akhir di manusia.
version: 2.0.0
tags: [hr, recruitment, cv, screening, excel, interview]
---

# HR Recruitment Screener

## Kapan dipakai
Pengguna memberi folder atau berkas CV (PDF/DOCX/gambar) dan meminta menyaring kandidat untuk suatu posisi, membuat peringkat, atau menyiapkan interview.

## Aturan etika dan privasi (tidak boleh dilonggarkan)
- Nilai **hanya** kualifikasi terkait pekerjaan. Jangan memakai, menyimpulkan, atau memberi bobot pada usia, jenis kelamin, agama, suku, status pernikahan, kehamilan, foto, disabilitas, atau nama/daerah asal.
- Skor adalah alat bantu; **keputusan akhir ada pada manusia**. Cantumkan itu di sheet `Kriteria`.
- Data pribadi kandidat tetap lokal; jangan dikirim ke layanan luar.
- Jangan menghubungi kandidat atau membuat acara kalender tanpa persetujuan pengguna.

## Alur
1. **Kriteria lowongan.** Minta atau susun dari deskripsi: posisi, level, skill wajib, skill nilai tambah, pengalaman minimum, lokasi/kerja jarak jauh, rentang gaji. Bila hanya diberi judul posisi, usulkan kriteria dan minta konfirmasi singkat. Tetapkan **bobot** (default di bawah) dan simpan di sheet `Kriteria`.
2. **Ekstrak tiap CV:** nama, kontak, pendidikan, pengalaman (perusahaan, jabatan, durasi), skill, sertifikasi, proyek, ekspektasi gaji bila tercantum. Hal yang tidak ada ditulis `tidak tercantum`. Bila CV gambar/scan, gunakan OCR dan tandai bagian meragukan.
3. **Skor (0-100) yang dapat dijelaskan:**
   - skill wajib 40, pengalaman relevan 30, nilai tambah 15, kejelasan dan kelengkapan CV 5, kecocokan lokasi/gaji 10 (bobot dapat disesuaikan dan harus dicatat).
   - Tiap komponen disertai alasan satu kalimat dan **kutipan bukti dari CV**. Tanpa bukti, nilai komponen itu 0, bukan tebakan.
   - Pengalaman dihitung dari tanggal yang tertulis; celah waktu dilaporkan tanpa penilaian.
4. **Tandai risiko dan hal yang perlu diverifikasi:** klaim tidak konsisten (tanggal tumpang tindih), jabatan tanpa tanggal, sertifikasi tanpa penerbit. Itu bahan pertanyaan, bukan alasan menolak.
5. **Rekomendasi:** `Lanjut` (skor tinggi dan semua syarat wajib terpenuhi), `Cadangan`, `Tidak sesuai syarat wajib` (sebut syarat yang tidak terpenuhi). Kandidat dengan skor mendekati batas ditandai "perlu tinjauan manusia".
6. **Workbook `output/screening-<posisi>.xlsx`:** `Ranking`, `Detail_Kandidat` (ekstraksi + bukti), `Kriteria`, `Pertanyaan_Interview` (3-5 per kandidat teratas, berdasar celah dan klaim yang perlu diuji, diselaraskan dengan kriteria), `Perlu_Review`.
7. **Jadwal interview** (opsional): baca slot kosong kalender pengguna (`calendar_list_events`), usulkan 3 slot per kandidat, dan buat draf undangan (WA/email, nada profesional). Jangan membuat acara atau mengirim sebelum disetujui.
8. Publikasikan dengan `artifact_publish`; ringkas 3 kandidat teratas beserta alasannya.

## Kasus tepi
- CV dalam bahasa berbeda: ekstrak apa adanya; terjemahkan hanya istilah penting.
- Kandidat internal atau rujukan: nilai dengan kriteria yang sama; catat sumbernya di kolom terpisah.
- Terlalu banyak CV (>50): proses bertahap dan laporkan progres; jangan menurunkan kualitas ekstraksi.
- Permintaan menyaring berdasarkan faktor terlarang (usia, gender, dll.): tolak dengan sopan dan tawarkan kriteria yang relevan dengan pekerjaan.

## Skill terkait
`hr-payroll-analysis`, `data-analyst-excel`, `email-formatter`, `office-docs`.
