---
name: data-analyst-excel
description: Analisis data CSV/XLSX multi-sheet menggunakan Python (pandas/openpyxl) dan hasilkan workbook Excel ringkasan + chart di output/.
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
