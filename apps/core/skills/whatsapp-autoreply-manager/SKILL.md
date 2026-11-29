---
name: whatsapp-autoreply-manager
description: "Kelola listener atau bridge auto-balas WhatsApp secara generik: ubah aturan/gaya balasan, cek log aktivitas, serta nyalakan atau hentikan job listener dengan aman."
version: 1.1.0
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
