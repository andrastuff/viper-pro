---
name: data-analyst-excel
description: Analisis data CSV/XLSX multi-sheet menggunakan Python (pandas/openpyxl) dan hasilkan workbook Excel ringkasan + chart di output/.
version: 1.2.0
tags: [excel, data, csv, analytics, python]
---

# Data Analyst & Excel Reporter

Gunakan skill ini saat pengguna memberikan file CSV/XLSX atau meminta analisis data bisnis, keuangan, atau operasional.

## Alur Kerja
1. **Inspeksi skema & sampel data** dengan `python_execute` (nama sheet, kolom, tipe data, missing values).
2. **Hitung metrik inti** (total, rata-rata, tren, outlier, grouping per kategori/periode).
3. **Buat workbook hasil di `output/*.xlsx`** dengan:
   - Sheet `Ringkasan_Eksekutif` (KPI utama + tabel agregasi rapi dengan format angka/mata uang).
   - Sheet `Data_Bersih` atau detail per segmen.
   - Chart PNG pendamping bila membantu visualisasi, lalu publikasikan semua lewat `artifact_publish`.

## Kualitas data (sebelum menghitung)
- Laporkan baris dan kolom yang dibaca, rentang tanggal, dan jumlah nilai kosong per kolom. Bila ada sheet banyak, sebut yang dipakai dan yang diabaikan.
- Normalkan format Indonesia (`1.234.567,89`, tanggal `dd/mm/yyyy`), spasi dan huruf besar-kecil pada nama kategori, dan duplikat. Catat tiap pembersihan di sheet `Catatan_Pembersihan` (apa, berapa baris, alasannya). Jangan membuang baris diam-diam.
- Kolom yang tipenya campur atau angka tersimpan sebagai teks ditandai, bukan ditebak.

## Aturan analisis
- Setiap angka di ringkasan harus bisa ditelusuri ke sheet/rumus; gunakan **rumus Excel hidup** untuk total dan agregasi, bukan angka mati, agar pengguna bisa mengubah data.
- Bedakan fakta dari tafsiran: "penjualan turun 12% dibanding bulan lalu" (fakta) vs "kemungkinan karena libur" (dugaan, beri label).
- Jangan menyimpulkan tren dari kurang dari 3 periode, dan sebut ukuran sampel bila kecil.
- Outlier dilaporkan dan dijelaskan, tidak otomatis dibuang.
- Data pribadi (NIK, nomor rekening, gaji per orang) tetap di file output lokal; jangan diringkas ke tempat lain tanpa diminta.

## Keluaran
1. Ringkasan 3-5 poin di chat: temuan utama, angka kuncinya, dan batasan data.
2. Workbook: `Ringkasan_Eksekutif`, `Data_Bersih`, agregasi per dimensi (kategori/periode), `Catatan_Pembersihan`, dan chart bila membantu.
3. Satu atau dua pertanyaan lanjutan yang masuk akal dari data, bukan daftar panjang.

## Contoh ringkasan di chat
```
Data: penjualan-2026.xlsx - 3 sheet, 18.420 baris, 1 Jan-28 Nov 2026, 1,2% sel kosong
Temuan: 1) Pendapatan Q3 naik 14% vs Q2 (Rp 4,1 M -> 4,7 M) 2) 3 pelanggan = 38% pendapatan
3) Oktober turun 9% - terkonsentrasi di 2 pelanggan (dugaan: tertunda, belum diverifikasi)
Batas: 212 baris tanpa tanggal dikecualikan; kategori disatukan (lihat Catatan_Pembersihan)
```

## Struktur rumus
Gunakan rumus Excel hidup (`SUMIFS`, `COUNTIFS`, `AVERAGEIFS`) yang merujuk `Data_Bersih`, nama tabel, dan sel yang diberi label, agar angka berubah bila data diubah dan mudah diaudit. Hindari angka mati di `Ringkasan_Eksekutif` kecuali berasal dari analisis yang tidak bisa dirumuskan (diberi catatan).

## Kasus tepi
- File besar (>100 ribu baris): proses dengan pandas, tulis agregat ke Excel, dan jangan memuat seluruh data ke chat.
- Sheet berisi sel gabungan atau header bertingkat: ratakan, catat transformasinya.
- Permintaan prediksi: gunakan `python-data-plotter` (regresi) dengan batasannya; jangan menjanjikan akurasi.

## Skill terkait
`python-data-plotter`, `finance-cashflow-cfo`, `hr-payroll-analysis`, `office-docs`.
