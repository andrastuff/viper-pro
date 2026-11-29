---
name: hr-payroll-analysis
description: "Analisis data HR dari file spreadsheet atau CSV: gaji, kenaikan gaji, absensi, cuti, lembur. Hasil dengan angka terverifikasi, anomali ditandai, data pribadi dijaga."
version: 2.0.0
tags: ["hr", "payroll", "analisis", "xlsx"]
---

# hr-payroll-analysis SOP

# HR & Payroll Analysis

Gunakan saat pengguna meminta analisis gaji, kenaikan gaji, absensi, cuti, atau lembur dari file di `input/` (xlsx, csv).

## Alur
1. **Profil data dulu.** Muat file dengan managed Python (pandas). Laporkan: jumlah baris, kolom, tipe, nilai kosong, duplikat ID karyawan, rentang tanggal. Jangan menganalisis sebelum struktur jelas.
2. **Normalisasi.** Samakan format angka (titik/koma ribuan Indonesia), mata uang, tanggal, dan nama departemen. Catat setiap perubahan yang dibuat.
3. **Hitung dengan kode, bukan tebakan.** Total, rata-rata, median, persentil, dan persentase kenaikan dihitung di Python. Tampilkan rumus untuk metrik turunan (mis. kenaikan % = (baru - lama) / lama).
4. **Tandai anomali.** Gaji nol atau negatif, kenaikan di luar 3 simpangan baku, karyawan ganda, tanggal masuk setelah tanggal analisis, cuti melebihi jatah. Daftar anomali dilaporkan terpisah, tidak dibuang diam-diam.
5. **Verifikasi.** Cek silang total per departemen dengan total keseluruhan. Bila selisih, jelaskan sebabnya sebelum melaporkan.
6. **Sajikan.** Ringkasan 3-5 temuan utama dahulu, lalu tabel pendukung. Grafik lewat skill `python-data-plotter`. Dokumen resmi lewat skill `office-docs` (tema default atau tema proyek yang sesuai).

## Aturan
- **Privasi:** jangan mencetak gaji per orang bernama di chat kecuali diminta eksplisit. Default: agregat per departemen/level. Jangan menyalin NIK, rekening, atau alamat ke output.
- **Jangan mengarang.** Bila kolom penting (mis. periode) tidak ada, tanyakan, jangan diasumsikan.
- **Asumsi dilaporkan.** Tulis asumsi (mis. kurs, hari kerja per bulan) di akhir hasil.
- Kenaikan gaji dan keputusan SDM adalah rekomendasi analitis, bukan keputusan. Sebutkan batas data.
- Simpan hasil di `output/` dan publikasikan dengan artifact_publish.

## Pitfall
- Angka Indonesia `1.500.000,50` dibaca pandas sebagai teks; ubah dengan hati-hati sebelum konversi.
- Sel gabungan di xlsx menghasilkan nilai kosong; isi ke bawah (ffill) hanya untuk kolom label, bukan angka.
- Persentase yang disimpan sebagai 0.05 versus 5 sering tercampur dalam satu kolom; periksa maksimumnya.

## Metrik yang umum diminta dan cara menghitungnya
- **Kenaikan gaji (%)** = (gaji baru - gaji lama) / gaji lama; laporkan median dan distribusi, bukan hanya rata-rata.
- **Compa-ratio** = gaji / titik tengah rentang level; di bawah 0,8 atau di atas 1,2 perlu ditinjau.
- **Absensi** = hari tidak hadir tanpa keterangan / hari kerja efektif; bedakan sakit, izin, cuti, alpa.
- **Lembur**: jumlah jam per orang per bulan dan biaya; tandai di atas batas internal. Aturan jam lembur dan tarifnya bergantung ketentuan ketenagakerjaan yang berlaku dan kebijakan perusahaan: sebut asumsi, tandai `(verifikasi)`, jangan menyatakan kepatuhan hukum.
- **Turnover** = karyawan keluar / rata-rata karyawan aktif pada periode.
- **Cuti**: sisa jatah, saldo negatif, dan cuti yang akan hangus.

## Format keluaran
1. 3-5 temuan utama dalam angka (agregat, bukan nama).
2. Tabel per departemen/level.
3. Daftar anomali terpisah dengan ID baris (bukan nama bila bisa).
4. Asumsi, batas data, dan hal yang perlu dikonfirmasi HR.

## Verifikasi
- [ ] Jumlah baris dan karyawan unik dilaporkan; total per departemen = total keseluruhan.
- [ ] Tidak ada nama + gaji individual di chat kecuali diminta eksplisit.
- [ ] Asumsi tertulis; angka hukum/regulasi diberi `(verifikasi)`.

## Skill terkait
`data-analyst-excel`, `python-data-plotter`, `office-docs`, `hr-recruitment-screener`.
