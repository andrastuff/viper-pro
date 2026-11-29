---
name: vendor-procurement
description: Bandingkan penawaran vendor (PDF/Excel/email) menjadi tabel perbandingan harga, termin, garansi, dan skor berbobot; hitung total biaya kepemilikan, tandai risiko dan spesifikasi tidak setara, lalu usulkan rekomendasi serta draf email negosiasi. Tidak mengirim apa pun tanpa persetujuan.
version: 2.0.0
tags: [procurement, vendor, quotation, excel, negosiasi]
---

# Vendor Procurement Comparator

## Kapan dipakai
Pengguna punya dua atau lebih penawaran (quotation) untuk barang/jasa yang sama dan ingin memilih vendor, menegosiasi, atau membuat dasar persetujuan pembelian.

## Aturan keras
- Jangan mengirim email atau pesan ke vendor tanpa persetujuan.
- Angka yang tidak terbaca jelas dari PDF ditandai `?` dan masuk daftar verifikasi, bukan ditebak.
- Bandingkan "apel dengan apel": spesifikasi yang tidak setara ditandai, bukan disamaratakan.
- Jangan membocorkan harga satu vendor ke vendor lain dalam draf negosiasi, kecuali pengguna menyuruh secara eksplisit.

## Alur
1. **Kumpulkan penawaran** dari berkas/folder yang disebut pengguna (PDF, DOCX, XLSX, lampiran email). Ekstrak per vendor: nama, tanggal dan **masa berlaku** penawaran, item, jumlah, harga satuan, PPN (termasuk/belum), ongkos kirim, instalasi, termin pembayaran, lead time, garansi, SLA/dukungan, syarat khusus, pengecualian.
2. **Susun kebutuhan baku** (spesifikasi minimum, jumlah, tanggal butuh) bersama pengguna; semua vendor dinilai terhadapnya.
3. **Normalisasi:** satuan, mata uang, basis PPN (semua ke eksklusif atau inklusif), periode (bulanan vs tahunan), unit paket.
4. **Hitung Total Cost of Ownership:** harga + PPN + ongkos kirim + instalasi/pelatihan + biaya berulang (lisensi, perawatan) selama horizon yang ditentukan (default 12-36 bulan). Efek termin (DP besar vs tempo 30 hari) dicatat sebagai biaya modal sederhana bila relevan, dengan asumsi bunga yang ditulis.
5. **Skor berbobot** (default; konfirmasi dengan pengguna): harga/TCO 40, kualitas dan kesesuaian spesifikasi 25, termin 15, lead time 10, garansi/dukungan 10. Rumus dan bobot di sheet agar dapat diubah. Syarat gugur (spesifikasi minimum tidak terpenuhi, penawaran kedaluwarsa) dipisah dari skor.
6. **Analisis risiko vendor:** ketergantungan, jaminan pengiriman, riwayat (bila pengguna punya), klausul penalti, ketentuan pembatalan, vendor tunggal.
7. **Workbook `output/perbandingan-vendor-<item>.xlsx`:** `Perbandingan` (matriks item x vendor, termurah disorot, item tak setara ditandai), `TCO`, `Skor`, `Syarat_Gugur`, `Risiko_Catatan`, `Verifikasi` (angka `?`), `Sumber` (berkas dan halaman asal tiap angka).
8. **Rekomendasi** singkat: pilihan utama, alasan 3 poin, dan kondisi yang akan mengubah pilihan (mis. "bila vendor B memperpanjang garansi ke 24 bulan, B menjadi pilihan").
9. **Draf negosiasi** per vendor: fokus pada hal yang bisa diubah (diskon volume, termin, garansi, lead time). Simpan di `output/` dan tampilkan; kirim hanya setelah disetujui.
10. Publikasikan dengan `artifact_publish`.

## Format ringkasan
Tabel 5 baris (vendor, TCO, skor, lead time, catatan) + rekomendasi + 3 hal yang perlu diverifikasi.

## Kasus tepi
- Penawaran sudah kedaluwarsa: tandai dan sarankan meminta perpanjangan.
- Harga mencantumkan "sampai persediaan habis" atau kurs mengambang: catat sebagai risiko dan minta kepastian.
- Hanya satu penawaran: lakukan analisis kewajaran terhadap spesifikasi dan sarankan minimal satu pembanding.
- Item bundel: pecah bila perlu untuk membandingkan, tanpa mengubah harga total.

## Skill terkait
`document-to-action-items`, `data-analyst-excel`, `email-formatter`, `finance-cashflow-cfo`.
