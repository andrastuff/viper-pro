---
name: finance-cashflow-cfo
description: Rekap mutasi rekening, invoice, dan tagihan menjadi laporan arus kas bulanan + proyeksi runway & skenario, dalam workbook Excel dan ringkasan CFO.
version: 1.0.0
tags: [finance, cashflow, runway, excel, cfo, rekening-koran]
---

# Finance Cashflow CFO

Pakai saat pengguna memberi rekening koran / mutasi (CSV, XLSX, PDF), daftar invoice (piutang), atau tagihan (hutang) dan ingin tahu arus kas, burn rate, runway, atau proyeksi.

## Alur Kerja
1. **Inspeksi input** (`python_execute`, pandas): kolom tanggal, debit/kredit, saldo, keterangan. Normalisasi tanggal (WIB), angka Indonesia (`1.234.567,89`), dan hapus baris saldo awal/akhir duplikat. Cek rekonsiliasi: saldo awal + kredit - debit = saldo akhir; laporkan selisih bila ada.
2. **Kategorisasi transaksi:** aturan kata kunci (gaji, sewa, pajak, vendor, penjualan, transfer internal, biaya bank). Transaksi tak terklasifikasi masuk `Perlu_Review`, jangan ditebak diam-diam. Transfer antar rekening sendiri dikeluarkan dari pendapatan/biaya.
3. **Hitung metrik:** arus kas masuk/keluar per bulan, net cash flow, burn rate rata-rata 3 bulan, runway = saldo kas / burn bersih, DSO dari piutang, hutang jatuh tempo 30/60/90 hari.
4. **Proyeksi 13 minggu** dengan tiga skenario (Base, Konservatif: pendapatan -20% & piutang telat 30 hari, Optimis). Tulis asumsi eksplisit di sheet sendiri.
5. **Buat `output/cashflow-<periode>.xlsx`:** `Ringkasan_CFO` (KPI + 3 temuan utama), `Arus_Kas_Bulanan`, `Kategori`, `Piutang_Hutang`, `Proyeksi_13_Minggu`, `Asumsi`, `Perlu_Review`. Gunakan rumus Excel hidup untuk total & proyeksi agar pengguna bisa mengubah asumsi. Tambahkan chart arus kas dan saldo.
6. **Publikasikan** via `artifact_publish`; jawaban akhir: saldo, runway dalam bulan, risiko terbesar, dan 2-3 tindakan yang disarankan.

## Aturan
- Hanya baca & analisis; jangan melakukan transfer/pembayaran. Rekomendasi pembayaran masuk daftar untuk persetujuan pengguna.
- Sebut selalu rentang tanggal data dan jumlah transaksi yang dianalisis; jangan ekstrapolasi dari data < 2 bulan tanpa memberi peringatan.
- Untuk rekonsiliasi dua sisi, gunakan juga `finance-transfer-reconciler`.
