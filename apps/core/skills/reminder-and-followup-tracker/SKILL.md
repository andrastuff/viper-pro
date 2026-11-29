---
name: reminder-and-followup-tracker
description: "Catat komitmen, janji, dan tenggat dari chat WhatsApp, email, atau rapat (lengkap dengan PIC, sumber, dan jatuh tempo), simpan di workspace, lalu pantau, tampilkan yang jatuh tempo atau terlambat, dan jadwalkan pengingat."
version: 2.0.0
tags: ["reminder", "followup", "tracker", "assistant"]
---

# Pelacak Janji & Tenggat

## Kapan dipakai
- "Catat bahwa Pak Budi janji kirim kontrak Jumat", "ingatkan saya cek pembayaran Senin", "apa yang jatuh tempo minggu ini?", "siapa yang belum menepati janji?".
- Dipanggil skill lain yang menghasilkan tindak lanjut: `meeting-notes-to-followup`, `invoice-chase`, `tax-compliance-id`, `whatsapp-chat-summary`.
- Bukan untuk jadwal kalender (pakai `calendar_create_event` dengan persetujuan) dan bukan untuk catatan bebas (pakai `conversation-journal`).

## Data yang dicatat
Satu berkas `projects/viper-assistant/reminders.json` berisi larik item. Tiap item:
| Field | Isi |
|---|---|
| `id` | `r-YYYYMMDD-NNN`, unik dan tidak dipakai ulang |
| `judul` | kalimat kerja pendek ("Kirim draf kontrak ke PT Maju") |
| `pic` | orang yang berjanji/bertanggung jawab (nama seperti tertulis di sumber) |
| `untuk` | pihak yang menunggu (opsional) |
| `sumber` | saluran, chat/orang, dan tanggal ("WA grup Ops, 2026-11-27") |
| `kutipan` | potongan kalimat asli yang menjadi dasar, maks 160 karakter |
| `dueDate` | `YYYY-MM-DD`, atau `null` bila tenggat tidak disebut (jangan menebak) |
| `status` | `open` / `done` / `dropped` |
| `dibuat`, `diperbarui` | tanggal ISO |
| `catatan` | konteks, bukti selesai, alasan dibatalkan |

## Alur
1. **Tangkap komitmen.** Dari teks sumber, ambil hanya kalimat yang berisi janji atau permintaan dengan orang yang jelas ("saya kirim besok", "tolong siapkan sebelum Rabu"). Pertanyaan, opini, dan rencana samar tidak dicatat.
2. **Tentukan tenggat dengan hati-hati.** "Besok/Jumat/minggu depan" dihitung dari tanggal pesan (bukan tanggal hari ini) di zona WIB. Bila tidak ada tenggat, simpan `null` dan tandai "tanpa tenggat" saat ditampilkan; jangan memberi tenggat karangan.
3. **Cegah duplikat.** Sebelum menambah, cari item `open` dengan `pic` sama dan judul mirip. Bila ada, perbarui itu (misal tenggat berubah) dan catat perubahan di `catatan`.
4. **Tampilkan sebelum menyimpan** bila lebih dari 3 item baru atau bila ada yang ambigu; item tunggal yang jelas boleh disimpan langsung lalu disebutkan.
5. **Pantau.** Saat diminta cek, atau dipanggil briefing pagi, kelompokkan:
   - **Terlambat** (`dueDate` < hari ini), urut dari yang paling lama;
   - **Hari ini**;
   - **3 hari ke depan**;
   - **Tanpa tenggat** (jumlah saja, tampilkan bila diminta).
   Tiap baris: judul, PIC, tenggat, umur keterlambatan, sumber singkat.
6. **Jadwalkan pengingat** bila pengguna memintanya pada waktu tertentu: `schedule_followup` dengan `delayMinutes` atau `at` (ISO 8601 dengan offset WIB) dan `prompt` yang mandiri ("Cek apakah invoice INV-014 sudah dibayar; laporkan ke pengguna"). Batas sistem: maksimal 10 tindak lanjut tertunda sekaligus, jarak maksimal 7 hari, dan rantai tindak lanjut-yang-menjadwalkan-tindak-lanjut dibatasi 3. Untuk tenggat lebih jauh, jadwalkan pengingat ke tanggal paling dekat yang diizinkan lalu jadwalkan ulang saat muncul.
7. **Tutup item.** Tandai `done` hanya bila ada bukti (pesan konfirmasi, dokumen diterima) atau pengguna menyatakannya; simpan bukti di `catatan`. Item yang tidak relevan lagi menjadi `dropped` dengan alasan.

## Aturan keras
- **Jangan menandai `done`, mengubah tenggat orang lain, atau mengirim pesan penagihan/pengingat ke PIC tanpa persetujuan pengguna.** Draf pengingat boleh disiapkan dan ditampilkan.
- Catat apa yang tertulis; jangan menambah janji yang tidak pernah diucapkan.
- Jangan menyalin isi pesan panjang atau data sensitif (nomor rekening, NIK) ke berkas; cukup kutipan pendek.
- Berkas ini milik satu profil; jangan mencampur data profil/perusahaan lain.

## Format keluaran (contoh)
```
Terlambat (2)
- Kirim draf kontrak - Pak Budi - tenggat 24 Nov (3 hari) - WA Ops 20 Nov
Hari ini (1)
- Bayar PPh 21 - Bu Sari - 29 Nov - tax-compliance-id
3 hari ke depan (2) ...
```
Akhiri dengan satu usulan tindakan ("Mau saya siapkan draf pengingat untuk Pak Budi?").

## Kasus tepi
- Berkas belum ada: buat dengan larik kosong dan beri tahu lokasinya.
- Berkas rusak (JSON tidak valid): jangan menimpa; simpan salinan `reminders.json.bak-<tanggal>`, perbaiki, dan laporkan.
- Dua orang menjanjikan hal yang sama: catat dua item dan hubungkan lewat `catatan`.
- Tenggat berupa rentang ("minggu depan"): gunakan hari terakhir rentang dan tulis rentangnya di `catatan`.

## Skill terkait
`meeting-notes-to-followup`, `daily-briefing-morning`, `invoice-chase`, `conversation-journal`.
