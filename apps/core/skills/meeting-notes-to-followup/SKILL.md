---
name: meeting-notes-to-followup
description: "Ubah catatan atau transkrip rapat menjadi notulen terstruktur: keputusan, tindakan (tugas, PIC, tenggat), pertanyaan terbuka, dan draf pesan tindak lanjut ke WhatsApp atau email."
version: 2.0.0
tags: ["meeting", "followup", "productivity"]
---

# Notulen Rapat ke Tindakan & Tindak Lanjut

## Kapan dipakai
Setelah rapat: pengguna menempel catatan, memberi berkas di `input/`, atau menyebut transkrip hasil `meeting-transcriber-local`. Untuk dokumen kontrak/spesifikasi (bukan rapat) pakai `document-to-action-items`.

## Alur
1. **Baca sumber** (teks langsung, `input/*`, atau transkrip bertimestamp). Catat: tanggal, peserta, tujuan rapat. Bila tidak disebut, tulis "tidak tercatat"; jangan menebak.
2. **Ekstrak secara faktual:**
   - **Keputusan:** apa yang disepakati dan siapa yang memutuskan. Bedakan "sepakat" dari "akan dipertimbangkan".
   - **Tindakan:** `Tugas | PIC | Tenggat | Dependensi`. PIC dan tenggat hanya bila **disebut**; selain itu `PIC: belum ditentukan` dan `Tenggat: belum ditentukan`.
   - **Pertanyaan/blocker terbuka:** siapa yang harus menjawab.
   - **Angka dan tanggal penting** dengan konteksnya.
3. **Tandai ketidakpastian.** Bagian transkrip yang tidak jelas ditulis `[tidak jelas, menit ~12:40]`, bukan dikarang. Dua tafsir berbeda dicatat keduanya.
4. **Susun notulen** satu halaman: Ringkasan (3-5 kalimat), Keputusan, Tindakan (tabel), Pertanyaan terbuka, Rapat berikutnya (bila disebut).
5. **Siapkan draf tindak lanjut** (WhatsApp ringkas atau email via `email-formatter`): ucapan terima kasih, ringkasan keputusan, daftar tindakan per PIC dengan tenggatnya, permintaan koreksi bila ada yang keliru.
6. **Tawarkan pencatatan** tindakan ke `reminder-and-followup-tracker` (dan pengingat terjadwal) setelah pengguna setuju.
7. Publikasikan notulen sebagai dokumen bila panjang atau diminta (`office-docs` + `artifact_publish`).

## Aturan keras
- **Jangan mengarang PIC atau tenggat.** Pembagian tugas hanya dari apa yang diucapkan.
- **Jangan mengirim ke WhatsApp/email sebelum pengguna menyetujui isi dan penerimanya** (kirim lewat `whatsapp-send-approved` atau `email-smtp`/Gmail).
- Rapat memuat data sensitif (gaji, kontrak, kesehatan): ringkas seperlunya dan jangan menaruh detailnya di pesan grup.
- Pastikan nama peserta ditulis benar; bila transkrip salah dengar ("beauty" untuk "Budi"), minta konfirmasi.

## Format keluaran (contoh tabel tindakan)
| # | Tugas | PIC | Tenggat | Catatan |
|---|---|---|---|---|
| 1 | Kirim penawaran revisi | Budi | 3 Des | disebut langsung |
| 2 | Cek ketersediaan vendor | belum ditentukan | belum ditentukan | usul Sari ikut cek |

## Kasus tepi
- Rapat tanpa keputusan: katakan jelas dan ringkas diskusinya; jangan membuat keputusan palsu.
- Beberapa rapat dalam satu transkrip: pisahkan per topik/sesi.
- Bahasa campuran: pertahankan istilah asli; terjemahkan hanya bila diminta.

## Skill terkait
`meeting-transcriber-local`, `reminder-and-followup-tracker`, `email-formatter`, `whatsapp-send-approved`.
