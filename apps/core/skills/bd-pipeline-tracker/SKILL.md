---
name: bd-pipeline-tracker
description: "Rekap progres prospek/penjualan (Existing, Hot Prospect, Done, kendala) dari laporan harian WhatsApp atau catatan teks ke file spreadsheet XLSX/CSV di output/."
version: 2.1.0
tags: ["sales", "pipeline", "spreadsheet"]
---

# bd-pipeline-tracker SOP

Tujuan: mengekstrak data prospek dari laporan harian grup WhatsApp (atau teks laporan yang diberikan pengguna) ke file rekap `output/bd-pipeline-<YYYY-MM>.xlsx` (atau `.csv`).

## Alur
1. Ambil data laporan dari grup WhatsApp yang diminta pengguna (via bridge/tool WhatsApp atau cache `all-chats-<YYYY-MM-DD>.json`).
2. Ekstrak per tanggal & PIC yang muncul di laporan:
   - Tim, PIC, Target, ACT, ACH (%)
   - Nama Klien/Prospek, Kategori (`Existing`, `Done`, `Hot Prospect`), Nominal, Catatan/Kendala
3. Gunakan Python (`openpyxl` / `pandas` di managed environment) untuk menulis/memperbarui file di `output/`.
4. Publikasikan file hasil dengan `artifact_publish` sebelum menyebutkannya ke pengguna.
5. Jangan mengarang nominal atau status prospek yang tidak tertulis di laporan.
6. **Hanya membaca dan merekap.** Jangan mengirim pesan, men-tag orang, atau mengubah isi grup. Hasil rekap dikirim ke grup/orang lain hanya setelah pengguna menyetujui isi dan tujuannya.
7. Bila satu klien muncul dengan beberapa nominal atau status berbeda pada hari berbeda, simpan sebagai riwayat (kolom `Tanggal Laporan`) dan tandai perubahan status; jangan menimpa diam-diam.
8. Nominal yang ditulis ambigu ("50jt", "1,2 M", "500rb") dinormalkan ke angka rupiah penuh dan ditandai di kolom `Catatan` bila tafsirnya tidak pasti.
9. Jumlahkan total per kategori dengan rumus Excel (bukan angka mati) dan sertakan sheet `Perlu_Review` untuk baris yang tidak bisa dipastikan.
10. Untuk rekap lintas grup atau tanpa struktur sales, pakai `whatsapp-chat-summary`.

## Kapan dipakai
Rekap progres prospek/penjualan dari laporan harian grup WhatsApp atau teks laporan yang ditempel. Untuk ringkasan umum chat pakai `whatsapp-chat-summary`; untuk laporan direksi pakai `weekly-executive-report`.

## Struktur workbook `output/bd-pipeline-<YYYY-MM>.xlsx`
- `Laporan_Harian`: `Tanggal Laporan | Tim | PIC | Klien/Prospek | Kategori | Nominal (Rp) | Target | ACT | ACH % | Catatan/Kendala | Sumber (grup, waktu)`.
- `Ringkasan`: total per kategori (`Existing`, `Done`, `Hot Prospect`), total ACT vs Target per tim, ACH % (rumus hidup), 5 prospek terbesar.
- `Riwayat_Status`: perubahan status per klien dari waktu ke waktu.
- `Perlu_Review`: baris yang ambigu (nominal tidak jelas, klien disebut tanpa kategori, PIC tidak diketahui).

## Aturan ekstraksi
- Kategori hanya dari kata yang ada ("closing", "deal", "done" -> `Done`; "hot", "tinggal tanda tangan" -> `Hot Prospect`); bila tidak jelas, `Perlu_Review`, bukan ditebak.
- Satu klien yang muncul dua kali pada hari yang sama: gabungkan bila jelas sama, jika tidak catat keduanya.
- Nominal "50jt" -> 50000000, "1,2 M" -> 1200000000, "500rb" -> 500000; tulis cara baca asli di `Catatan` bila tafsirnya tidak pasti.
- ACH % dihitung ulang dari ACT/Target; bila berbeda dari yang ditulis PIC, tampilkan keduanya.

## Verifikasi
- [ ] Total per kategori sama dengan jumlah baris sumber.
- [ ] Tidak ada nominal atau status yang tidak tertulis di laporan.
- [ ] Sheet `Perlu_Review` disebut di ringkasan bila tidak kosong.
