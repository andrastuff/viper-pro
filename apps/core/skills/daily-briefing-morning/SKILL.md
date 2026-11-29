---
name: daily-briefing-morning
description: "Briefing pagi gabungan: agenda Google Calendar hari ini, email penting yang belum dibalas, dan tindak lanjut WhatsApp kemarin dalam satu ringkasan ringkas."
version: 1.0.0
tags: ["briefing", "productivity", "digest"]
---

# daily-briefing-morning SOP

# Briefing Pagi Gabungan

Tujuan: menyusun ringkasan pagi satu halaman dari kalender, email, dan WhatsApp.

## Alur
1. **Kalender & Email (baca-saja):** gunakan pola `google-workspace-digest` untuk mengambil agenda Google Calendar hari ini (WIB) dan email penting/belum dibalas dalam 24 jam terakhir.
2. **WhatsApp (baca-saja):** cek rekap WhatsApp terbaru (`all-chats-<tanggal>.json` atau `whatsapp-daily-recap`) untuk pesan yang butuh tindak lanjut atau belum terjawab.
3. **GitHub (baca-saja, lewati jika `gh auth status` gagal):** PR terbuka milik pengguna dan yang meminta review (`gh search prs --review-requested=@me --state=open`), status CI terbaru (`gh pr checks`), dan issue yang ditugaskan (`gh issue list --assignee @me`). Laporkan hanya yang berubah/butuh tindakan.
4. **Susun Briefing:**
   - **Agenda Hari Ini:** jam, judul meeting, peserta/lokasi.
   - **Email Prioritas:** pengirim, subjek, ringkasan 1 baris, saran tindak lanjut.
   - **Tindak Lanjut WhatsApp:** grup/kontak, poin penting, status.
   - **GitHub:** PR menunggu review, CI merah, issue baru.
   - **Fokus Utama Hari Ini:** maksimal 3 prioritas.
5. Jangan mengirim email atau pesan WhatsApp otomatis dari briefing ini tanpa persetujuan pengguna.

## Penjadwalan 08:00
Buat jadwal agen persisten (`POST /api/v1/agents/persistent/:id/schedules`) dengan `intervalMinutes: 1440`,
`startAt` = 08:00 WIB berikutnya (mis. `2026-12-01T08:00:00+07:00`), `notifyChannel: "telegram"`, dan prompt
"Jalankan skill daily-briefing-morning". Slot tetap di 08:00 walau eksekusi telat; slot yang terlewat saat mati dilewati.
