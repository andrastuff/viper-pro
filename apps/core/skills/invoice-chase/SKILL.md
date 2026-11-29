---
name: invoice-chase
description: Tagih piutang dengan rapi - susun aging invoice dari Excel atau rekening koran, cocokkan pembayaran yang sudah masuk, lalu siapkan pengingat bertingkat (WhatsApp atau email) per pelanggan. Mengirim hanya setelah disetujui.
version: 1.0.0
tags: [piutang, penagihan, invoice, aging, whatsapp, email, keuangan]
---

# Invoice Chase (penagihan piutang)

Pakai saat pengguna bilang: invoice belum dibayar, piutang, tagih klien, aging, jatuh tempo, "siapa yang belum bayar".

## Aturan keras
- **Jangan mengirim apa pun** (WhatsApp, email, telepon) sebelum pengguna menyetujui daftar penerima dan isi pesannya. Pesan lama pun diperiksa ulang tiap kali.
- **Cek pembayaran dulu, selalu.** Sebelum draft atau kirim, cocokkan lagi dengan rekening koran/mutasi terbaru. Menagih yang sudah bayar merusak hubungan.
- Hanya hubungi kontak yang tercatat sebagai penagihan untuk pelanggan itu. Jangan membagikan data satu pelanggan ke pelanggan lain.
- Tidak ada ancaman, tekanan emosional, atau menyebut langkah hukum. Eskalasi tegas selalu lewat manusia.
- Jangan mengarang nominal, tanggal, atau nomor invoice. Selisih masuk `Perlu_Review`.
- Kirim hanya jam wajar (08.00-18.00 WIB, bukan hari libur) kecuali pengguna menentukan lain.

## Alur
1. **Kumpulkan data piutang** dari file yang disebut pengguna (xlsx/csv/pdf; lihat `document-inbox-processor`): nomor invoice, pelanggan, tanggal, jatuh tempo, nominal, terbayar sebagian, kontak penagihan.
2. **Cocokkan pembayaran** dari rekening koran/mutasi (lihat `finance-cashflow-cfo`): cocokkan nominal dan nama/nomor invoice di keterangan. Pembayaran sebagian dikurangkan; yang ambigu masuk `Perlu_Review`, bukan ditebak.
3. **Hitung aging** per invoice dan per pelanggan: belum jatuh tempo, 1-30, 31-60, 61-90, >90 hari. Total per kelompok dan 5 pelanggan dengan sisa terbesar.
4. **Tulis `output/aging-piutang-<tanggal>.xlsx`**: `Ringkasan`, `Per_Invoice`, `Per_Pelanggan`, `Pembayaran_Dicocokkan`, `Perlu_Review`, `Draft_Pengingat`. Gunakan rumus hidup supaya bisa diubah.
5. **Pilih tahap pengingat** per invoice (sesuaikan dengan kebiasaan pelanggan; default):
   - H-3 sebelum jatuh tempo: pengingat ramah, sertakan nomor invoice dan rekening tujuan.
   - H+1 sampai H+7: sopan, tanyakan kendala, tawarkan bantuan.
   - H+14: jelas dan tegas soal tanggal pembayaran yang diharapkan.
   - H+30 ke atas: **tidak dikirim otomatis**; siapkan ringkasan untuk pemilik usaha memutuskan (telepon, negosiasi termin, penghentian layanan).
6. **Draft pesan** dalam Bahasa Indonesia yang sopan, singkat, satu pesan per pelanggan (gabungkan beberapa invoice), memuat: sapaan, nomor invoice, nominal sisa, jatuh tempo, cara bayar, ucapan terima kasih, dan permintaan konfirmasi bila sudah bayar. Pilih saluran sesuai kebiasaan pelanggan.
7. **Tampilkan** ringkasan aging + draft ke pengguna. Setelah disetujui: kirim lewat `whatsapp-send-approved` atau email (`email-smtp`), catat tanggal kirim di sheet, dan jadwalkan tindak lanjut lewat `reminder-and-followup-tracker` (mis. cek pembayaran 3 hari kemudian).
8. Publikasikan xlsx dengan `artifact_publish`.

## Contoh nada
- Ramah (H-3): "Selamat pagi Bu Ani, mengingatkan invoice INV-2026-014 sebesar Rp 12.500.000 jatuh tempo 5 Desember. Pembayaran ke rekening ... Terima kasih."
- Tegas (H+14): "Bu Ani, invoice INV-2026-014 (Rp 12.500.000) sudah lewat 14 hari. Mohon kepastian tanggal pembayarannya hari ini. Bila ada kendala, kabari agar kita cari solusinya."

## Batas
- Tidak memutuskan diskon, pemotongan denda, atau perubahan termin: tawarkan sebagai opsi untuk pemilik.
- Sengketa invoice (barang/jasa dipermasalahkan): hentikan pengingat otomatis dan tandai `Sengketa`.
