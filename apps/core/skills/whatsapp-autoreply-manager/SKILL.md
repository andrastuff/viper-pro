---
name: whatsapp-autoreply-manager
description: "Kelola listener auto-balas WhatsApp grup Duluin BD SaaS Daily Report: ubah aturan/gaya balasan, cek log balasan, serta nyalakan atau hentikan job listener dengan aman."
version: 1.0.0
tags: ["whatsapp", "autoreply", "automation"]
---

# whatsapp-autoreply-manager SOP

# Kelola Listener Auto-Balas WhatsApp

Tujuan: mengelola `projects/viper-whatsapp/app/bd_saas_autoreply.js` dan `bd_saas_autoreply.config.json`.

## Aturan wajib
1. Hanya satu proses Chrome `LocalAuth` (`$HOME/Library/Application Support/viper-whatsapp/session`) yang boleh berjalan pada satu waktu.
2. Sebelum menjalankan ulang listener atau menjalankan skrip kirim/baca lain:
   - Cek job aktif lewat `job_list`.
   - Batalkan job listener yang sedang berjalan lewat `job_cancel`.
   - Pastikan proses Chrome `viper-whatsapp/session` sudah berhenti (`pkill -f "viper-whatsapp/session" || true`).
3. Perubahan aturan balasan, `replyAll`, `maxRepliesPerHour`, atau `senderCooldownMinutes` dilakukan di `projects/viper-whatsapp/app/bd_saas_autoreply.config.json`, lalu restart listener.
4. Untuk melihat aktivitas balasan, baca tail log `$HOME/Library/Application Support/viper-whatsapp/bd-saas-autoreply.log` atau `job_status`.
5. Jangan mengaktifkan `dryRun: false` untuk grup/kontak baru di luar whitelist tanpa persetujuan pengguna.
