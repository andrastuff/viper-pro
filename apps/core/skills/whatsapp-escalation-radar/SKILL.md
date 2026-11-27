---
name: whatsapp-escalation-radar
description: "Pindai grup operasional WhatsApp (Issues Escalation, Operation Office, Legal Support, Finance) untuk menyaring isu kritis, blocker, dan permintaan keputusan yang belum direspons."
version: 1.0.0
tags: ["whatsapp", "escalation", "assistant"]
---

# whatsapp-escalation-radar SOP

# Radar Eskalasi & Approval WhatsApp

Tujuan: menyaring isu kritis, blocker, dan permintaan keputusan dari grup operasional WhatsApp.

## Alur
1. Baca data chat hari ini dari `$HOME/Library/Application Support/viper-whatsapp/all-chats-<YYYY-MM-DD>.json` (atau jalankan `read_all_today.js` jika belum ada; hentikan sementara listener jika memakai `LocalAuth` yang sama).
2. Fokus pada grup operasional utama: `Duluin - Issues Escalation`, `Operation Office Duluin`, `Duluin - Legal Support`, `Duluin DG - Finance`, `Duluin - Legal, Accounting & Tax`, `Duluin - Board Member`.
3. Saring pesan yang mengandung:
   - Permintaan approval/keputusan/tanda tangan/NDA
   - Kendala teknis/operasional/pembayaran/eskalasi klien
   - Mention langsung ke pengguna (`MAHEN` / `62811163319`) yang belum dibalas
4. Sajikan ringkasan terurut berdasarkan urgensi: **Butuh Keputusan Sekarang**, **Blocker Operasional**, dan **Info Penting**.
5. Jangan mengirim balasan atau menyetujui apa pun tanpa persetujuan pengguna.
