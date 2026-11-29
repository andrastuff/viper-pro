---
name: whatsapp-escalation-radar
description: "Pindai grup atau chat WhatsApp yang aktif untuk menyaring isu kritis, blocker, dan permintaan keputusan yang belum direspons."
version: 1.1.0
tags: ["whatsapp", "escalation", "assistant"]
---

# whatsapp-escalation-radar SOP

Tujuan: menyaring isu kritis, blocker, dan permintaan keputusan dari grup atau chat WhatsApp yang relevan dengan permintaan pengguna.

## Alur
1. Ambil data chat terbaru lewat bridge/tool WhatsApp yang aktif (`127.0.0.1:4789` atau file cache `all-chats-<YYYY-MM-DD>.json` di direktori data WhatsApp bila tersedia).
2. Filter ke grup/chat yang disebut pengguna (atau daftar grup operasional yang terhubung jika pengguna meminta ringkasan umum) — jangan menebak nama grup yang tidak ada.
3. Saring pesan yang mengandung:
   - Permintaan approval, keputusan, tanda tangan, atau dokumen penting
   - Kendala teknis, operasional, pembayaran, atau eskalasi klien
   - Mention atau pertanyaan langsung ke pengguna/tim terkait yang belum dibalas
4. Sajikan ringkasan terurut berdasarkan urgensi: **Butuh Keputusan Sekarang**, **Blocker Operasional**, dan **Info Penting**.
5. Jangan mengirim balasan atau menyetujui apa pun tanpa persetujuan pengguna.
