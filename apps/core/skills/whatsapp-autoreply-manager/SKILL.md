---
name: whatsapp-autoreply-manager
description: "Kelola listener atau bridge auto-balas WhatsApp secara generik: ubah aturan/gaya balasan, cek log aktivitas, serta nyalakan atau hentikan job listener dengan aman."
version: 1.3.0
tags: ["whatsapp", "autoreply", "automation"]
---

# whatsapp-autoreply-manager SOP

Tujuan: mengelola listener/bridge auto-balas WhatsApp yang aktif di workspace dengan aman tanpa konflik sesi.

## Aturan wajib
1. Pastikan hanya satu proses Chrome/sesi `LocalAuth` WhatsApp yang berjalan pada satu waktu agar sesi tidak bentrok.
2. Sebelum menjalankan ulang listener atau skrip kirim/baca lain:
   - Cek job aktif lewat `job_list`.
   - Hentikan job listener lama lewat `job_cancel` jika memakai direktori sesi yang sama.
3. Perubahan aturan balasan (`replyAll`, `maxRepliesPerHour`, `senderCooldownMinutes`, whitelist) dilakukan di file konfigurasi listener yang aktif di proyek, lalu restart listener.
4. Untuk melihat aktivitas balasan, periksa tail log listener atau `job_status`.
5. Jangan mengaktifkan auto-reply live (`dryRun: false`) untuk grup atau kontak baru di luar whitelist tanpa persetujuan pengguna.
6. Skill ini mengelola **mesin** auto-balas, bukan isi percakapan: jangan menulis atau mengirim pesan WhatsApp atas nama pengguna di sini. Pengiriman pesan tertentu memakai `whatsapp-send-approved` setelah isi dan penerimanya disetujui.
7. Perubahan yang membuat balasan otomatis lebih luas atau lebih sering (`replyAll: true`, menaikkan `maxRepliesPerHour`, memperpendek `senderCooldownMinutes`, menambah whitelist) **butuh persetujuan pengguna**, dengan ringkasan dampaknya ("balasan ke semua kontak, hingga N per jam").
8. Mulai dari `dryRun: true` untuk aturan baru, tunjukkan beberapa contoh balasan yang akan terkirim, lalu minta persetujuan sebelum `dryRun: false`.
9. Saat membaca log, jangan menampilkan nomor telepon lengkap atau isi pesan pribadi; ringkas jumlah balasan, pengirim (disamarkan), dan error.

## Pemeriksaan setelah perubahan
- `job_status` menunjukkan listener berjalan (bukan crash-loop) dan tail log tidak berisi error sesi.
- Konfigurasi yang aktif sama dengan yang disetujui (baca ulang file konfigurasi, jangan mengandalkan ingatan).

## Contoh permintaan dan penanganan
- "Matikan auto-reply untuk grup X": cari job listener (`job_list`), ubah whitelist, restart, verifikasi log; tidak perlu persetujuan tambahan karena membatasi balasan, tetapi laporkan perubahannya.
- "Balas otomatis ke semua pesan masuk": ini memperluas balasan; jelaskan dampaknya, minta persetujuan, mulai dengan `dryRun: true`.
- "Kenapa tidak membalas?": cek `job_status` dan tail log; periksa sesi (QR kedaluwarsa), cooldown pengirim, batas per jam, dan whitelist.

## Kasus tepi
- Dua listener berjalan: hentikan yang lama (`job_cancel`) sebelum memulai yang baru; sesi ganda merusak `LocalAuth`.
- Konfigurasi tidak valid (JSON rusak): jangan menimpa; simpan salinan `.bak`, perbaiki, dan validasi sebelum restart.
- Listener crash-loop: hentikan dan laporkan galat; jangan restart berulang.
