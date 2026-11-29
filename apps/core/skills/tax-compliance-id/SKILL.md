---
name: tax-compliance-id
description: Siapkan kepatuhan pajak usaha di Indonesia - kalender setor/lapor (PPh 21, 23, 25, final UMKM, PPN, SPT Tahunan), rekap bulanan dari invoice dan bukti potong ke Excel, cek kelengkapan, dan pengingat jatuh tempo. Hanya menyiapkan; tidak melapor atau membayar.
version: 1.0.0
tags: [pajak, indonesia, ppn, pph, spt, coretax, excel, kepatuhan]
---

# Tax Compliance (Indonesia)

Pakai saat pengguna menyebut: pajak bulanan, SPT Masa/Tahunan, PPN, PPh 21/23/25/final, faktur pajak, bukti potong, e-Bupot, Coretax, atau "apa yang jatuh tempo bulan ini".

Skill ini **menyiapkan dan mengingatkan**. Ia tidak melapor, tidak membayar, dan bukan pengganti konsultan pajak.

## Aturan keras
- Aturan, tarif, dan tenggat pajak berubah. Angka di bawah adalah **titik awal yang harus diverifikasi** terhadap sumber resmi tahun berjalan (pajak.go.id, ketentuan DJP) sebelum dipakai. Tandai setiap angka yang belum diverifikasi dengan `(verifikasi)`.
- Jangan mengarang tarif, nomor pasal, atau status wajib pajak. Bila data tidak ada, tulis `Perlu data: ...`.
- Jangan menyimpan atau menulis NPWP, NIK, atau kredensial Coretax ke tempat selain file output lokal. Jangan meminta password Coretax.
- Melapor, membayar, atau mengirim apa pun ke DJP/klien/vendor hanya dilakukan manusia. Skill menyiapkan berkasnya saja.

## Langkah 1: kenali profil (tanya sekali, simpan di catatan profil)
- Jenis wajib pajak: orang pribadi usaha / PT / CV / yayasan.
- **PKP atau bukan** (menentukan kewajiban PPN dan faktur pajak).
- Memakai **PPh final UMKM** atau tarif umum.
- Punya karyawan (PPh 21)? Memotong PPh 23 ke vendor jasa?
- Siapa yang mengurus (internal / konsultan), supaya pengingat ke orang yang tepat.
Bila ragu, minta pengguna mengonfirmasi dari dokumen resmi (NIB, SK PKP). Jangan menebak.

## Langkah 2: kalender kewajiban (titik awal, verifikasi)
| Kewajiban | Bayar/setor | Lapor |
|---|---|---|
| PPh 21 / 23 / 26 (masa) | tgl 10 bulan berikutnya | tgl 20 bulan berikutnya |
| PPh 25 (angsuran) | tgl 15 bulan berikutnya | tgl 20 bulan berikutnya |
| PPh final UMKM (0,5% omzet) `(verifikasi)` | tgl 15 bulan berikutnya | ikut SPT Tahunan |
| PPN (PKP) | sebelum lapor | akhir bulan berikutnya |
| SPT Tahunan orang pribadi | - | 31 Maret |
| SPT Tahunan badan | - | 30 April |
Tenggat yang jatuh pada hari libur biasanya bergeser; cek kalender resmi. Buat kalender 12 bulan di `output/kalender-pajak-<tahun>.xlsx` sesuai profil, dan tawarkan pengingat lewat skill `reminder-and-followup-tracker` (H-5 dan H-1).

## Langkah 3: rekap bulanan
1. Kumpulkan sumber: invoice penjualan dan pembelian (Excel/PDF; lihat `document-inbox-processor`), bukti potong yang diterima, faktur pajak, rekening koran.
2. Ekstrak per dokumen: tanggal, pihak, NPWP pihak (bila ada), DPP, PPN, PPh yang dipotong atau dipungut, nomor faktur/bukti potong.
3. Tulis `output/rekap-pajak-<YYYY-MM>.xlsx` dengan rumus hidup:
   - `Penjualan` dan `Pembelian` (dengan kolom PPN dan nomor faktur),
   - `PPN` (keluaran - masukan, hanya bila PKP; kredit pajak hanya dari faktur yang sah),
   - `PPh_Dipotong_Pihak_Lain` (bukti potong yang kita terima, kredit pajak),
   - `PPh_Kita_Potong` (21/23/26 yang harus disetor),
   - `PPh_Final` (omzet bulan ini x tarif, bila memakai skema final),
   - `Perlu_Review` (dokumen tanpa nomor/NPWP, angka tidak terbaca, selisih),
   - `Sumber` (file asal tiap angka).
4. Hitung ringkasan: total yang harus disetor per jenis, tanggal jatuh tempo, dan sisa hari.

## Langkah 4: cek kelengkapan sebelum lapor
- Setiap penjualan punya faktur/bukti; setiap potongan punya bukti potong dengan nomor.
- Total di rekap cocok dengan buku besar atau rekening koran (selisih masuk `Perlu_Review`, jangan disamarkan).
- Bukti potong yang belum diterima dari klien: buat daftar dan draft permintaan (kirim hanya setelah disetujui).
- Faktur pajak masukan yang tidak sah atau tidak lengkap tidak dikreditkan; tandai.

## Langkah 5: keluaran
Ringkasan 5 baris: apa yang jatuh tempo, berapa, kapan, apa yang masih kurang. Publikasikan xlsx dengan `artifact_publish`. Akhiri dengan daftar hal yang harus dikonfirmasi konsultan pajak.

## Batas
- Skema khusus (PPh final jasa konstruksi, transfer pricing, pajak internasional, restitusi, pemeriksaan) di luar skill ini: arahkan ke konsultan.
- Tahun buku yang belum ditutup: angka bersifat sementara, katakan begitu.
