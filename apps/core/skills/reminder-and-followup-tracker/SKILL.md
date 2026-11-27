---
name: reminder-and-followup-tracker
description: "Catat komitmen, janji, dan tenggat dari chat WhatsApp atau email (beserta PIC dan tanggal jatuh tempo) ke workspace, lalu pantau dan ingatkan saat jatuh tempo."
version: 1.0.0
tags: ["reminder", "followup", "tracker", "assistant"]
---

# reminder-and-followup-tracker SOP

# Pelacak Janji & Tenggat

Tujuan: mencatat dan memantau komitmen/tenggat dari WhatsApp dan email.

## Alur
1. Simpan daftar komitmen di file workspace `projects/viper-assistant/reminders.json` (atau gunakan `conversation-journal` untuk catatan ringkas).
2. Setiap item mencatat: `id`, `judul`, `pic`, `sumber` (WA/Email + tanggal), `dueDate` (YYYY-MM-DD), `status` (`open` | `done`).
3. Saat diminta cek pengingat atau saat briefing pagi:
   - Tampilkan item yang jatuh tempo hari ini, terlambat (`overdue`), dan akan datang dalam 3 hari.
4. Jika pengguna meminta pengingat pada jam tertentu, jadwalkan lewat `schedule_followup` (sebutkan waktu jadwalnya ke pengguna).
5. Jangan menandai `done` atau mengirim pesan penagihan ke PIC tanpa persetujuan pengguna.
