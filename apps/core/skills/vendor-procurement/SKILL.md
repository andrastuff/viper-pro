---
name: vendor-procurement
description: Bandingkan penawaran vendor (PDF/Excel/email) menjadi tabel perbandingan harga, termin pembayaran, garansi, dan skor, lengkap dengan rekomendasi dan draft email negosiasi.
version: 1.0.0
tags: [procurement, vendor, quotation, excel, negosiasi]
---

# Vendor Procurement Comparator

Pakai saat pengguna punya 2+ penawaran harga (quotation) untuk barang/jasa yang sama dan ingin memilih vendor.

## Alur Kerja
1. **Kumpulkan penawaran** dari file/folder yang disebut pengguna (PDF, DOCX, XLSX, lampiran email). Ekstrak per vendor: nama, tanggal & masa berlaku penawaran, item, qty, harga satuan, PPN (termasuk/belum), ongkir, termin bayar, lead time, garansi, SLA/support, catatan khusus.
2. **Normalisasi:** samakan satuan, mata uang, dan basis PPN. Tandai item yang spesifikasinya tidak setara (jangan dibandingkan apel dengan jeruk) dan item yang hilang di salah satu penawaran.
3. **Hitung Total Cost of Ownership:** harga + PPN + ongkir + biaya tersembunyi (instalasi, lisensi tahunan); efek termin (mis. 30 hari vs DP 50%) sebagai biaya modal sederhana bila relevan.
4. **Skor berbobot** (bobot default, minta konfirmasi pengguna bila prioritas berbeda): harga 40, kualitas/spesifikasi 25, termin 15, lead time 10, garansi/support 10. Tampilkan rumus dan bobot di sheet agar bisa diubah.
5. **Buat `output/perbandingan-vendor-<item>.xlsx`:** `Perbandingan` (matriks item x vendor, sel termurah di-highlight), `TCO`, `Skor`, `Risiko_Catatan`, `Sumber` (file asal tiap angka).
6. **Rekomendasi singkat** + draft email negosiasi per vendor (mis. minta diskon volume, perpanjang termin). Draft saja, simpan di `output/`.
7. Publikasikan dengan `artifact_publish`.

## Aturan
- Jangan mengirim email ke vendor tanpa persetujuan pengguna.
- Angka yang tidak terbaca jelas dari PDF ditandai `?` dan dicantumkan di daftar verifikasi, bukan ditebak.
