---
name: finance-cashflow-cfo
description: Ubah mutasi rekening, invoice, dan tagihan menjadi laporan arus kas bulanan, burn rate, runway, dan proyeksi 13 minggu tiga skenario dalam Excel dengan rumus hidup, plus ringkasan ala CFO. Baca-saja; tidak melakukan pembayaran.
version: 2.0.0
tags: [finance, cashflow, runway, excel, cfo, rekening-koran]
---

# Finance Cashflow CFO

## Kapan dipakai
Pengguna memberi rekening koran/mutasi (CSV, XLSX, PDF), daftar invoice (piutang), atau tagihan (hutang) dan bertanya: arus kas, burn rate, runway, "uang cukup sampai kapan", proyeksi, atau "kenapa kas turun".

## Aturan keras
- **Baca dan analisis saja.** Jangan melakukan transfer atau pembayaran. Rekomendasi pembayaran masuk daftar untuk persetujuan pengguna.
- Sebut selalu rentang tanggal dan jumlah transaksi yang dianalisis. Jangan mengekstrapolasi dari data kurang dari 2 bulan tanpa peringatan.
- Rekening dan nominal sensitif tetap di berkas lokal; ringkasan di chat menyamarkan nomor rekening (4 digit terakhir).
- Kategori yang tidak pasti masuk `Perlu_Review`, tidak ditebak.

## Alur
1. **Inspeksi input** (managed Python/pandas): kolom tanggal, debit/kredit, saldo, keterangan; jumlah baris; rentang tanggal; duplikat. Untuk PDF/gambar gunakan ekstraksi dokumen dan tandai hasil yang meragukan.
2. **Normalisasi:** tanggal ke WIB, angka Indonesia (`1.234.567,89`), buang baris saldo awal/akhir yang terhitung ganda, samakan nama pihak.
3. **Rekonsiliasi saldo:** saldo awal + total kredit - total debit = saldo akhir. Selisih dilaporkan sebagai temuan, bukan disembunyikan.
4. **Kategorisasi** dengan aturan kata kunci yang ditampilkan di sheet `Aturan`: penjualan, gaji, sewa, pajak, vendor, utilitas, biaya bank, transfer internal, pinjaman. Transfer antar rekening sendiri dikeluarkan dari pendapatan dan biaya.
5. **Metrik:**
   - arus kas masuk/keluar dan **net cash flow** per bulan;
   - **burn rate** = rata-rata pengeluaran bersih 3 bulan terakhir;
   - **runway (bulan)** = saldo kas / burn bersih (jika burn <= 0, runway "tidak terbatas pada tren ini");
   - **DSO** dari piutang, **DPO** dari hutang;
   - hutang jatuh tempo 30/60/90 hari; konsentrasi pendapatan (5 pelanggan terbesar).
6. **Proyeksi 13 minggu** dengan tiga skenario: **Base** (pola 3 bulan terakhir + jadwal tagihan/piutang yang diketahui), **Konservatif** (pendapatan -20%, piutang telat 30 hari), **Optimis** (piutang tepat waktu). Asumsi eksplisit di sheet `Asumsi` dan dapat diubah.
7. **Workbook `output/cashflow-<periode>.xlsx`:** `Ringkasan_CFO`, `Arus_Kas_Bulanan`, `Kategori`, `Aturan`, `Piutang_Hutang`, `Proyeksi_13_Minggu`, `Asumsi`, `Perlu_Review`. Gunakan rumus Excel hidup dan chart arus kas dan saldo.
8. **Publikasi** `artifact_publish`; ringkas di chat.

## Format ringkasan di chat
Saldo, runway (bulan), tren net cash flow, 3 pengeluaran terbesar, risiko terbesar (mis. "piutang >60 hari Rp ..."), dan 2-3 tindakan yang disarankan (menunda biaya X, menagih Y lewat `invoice-chase`, menegosiasi termin Z). Akhiri dengan batas data.

## Kasus tepi
- Beberapa rekening/mata uang: analisis per rekening lalu gabungkan; konversi mata uang hanya dengan kurs yang disebut pengguna.
- Pendapatan musiman: bandingkan dengan bulan yang sama tahun lalu bila ada.
- Pinjaman atau suntikan modal: pisahkan dari arus operasional.
- Data tidak lengkap: tampilkan hasil dengan label "parsial" dan sebutkan apa yang kurang.

## Skill terkait
`invoice-chase`, `finance-transfer-reconciler`, `tax-compliance-id`, `data-analyst-excel`, `weekly-executive-report`.
