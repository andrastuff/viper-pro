---
name: dual-channel-dispatcher
description: "Menyelaraskan pengiriman laporan, notifikasi, dan persetujuan dua arah antara Telegram (@viperAst_bot) dan WhatsApp Bridge secara aman."
version: 1.0.0
tags: [custom, autonomous]
---

# dual-channel-dispatcher SOP

# Dual-Channel Dispatcher (Telegram & WhatsApp Sync)

Tujuan: menyalurkan laporan, ringkasan, atau berkas ke channel yang paling tepat (Telegram untuk pemilik/mobile, WhatsApp untuk tim/klien) dengan tetap menjaga aturan persetujuan eksplisit.

## Alur Kerja
1. **Identifikasi Channel Tujuan:**
   - **Telegram (`@viperAst_bot`):** cocok untuk laporan pribadi, ringkasan harian, atau notifikasi cepat ke pemilik (`@pranamahendra`).
   - **WhatsApp (`http://127.0.0.1:4789`):** cocok untuk meneruskan dokumen/pesan ke rekan kerja, klien, atau grup operasional.
2. **Aturan Persetujuan Ketat:**
   - Pengiriman ke WhatsApp **wajib** mengikuti SOP `whatsapp-send-approved`: tampilkan nama penerima, ID chat (`@lid` / `@c.us`), isi pesan persis, dan daftar file lampiran, lalu tunggu persetujuan eksplisit sebelum memanggil `/send` atau `/send-media`.
   - Jangan pernah meneruskan data sensitif (KTP, NPWP, kredensial, mutasi rekening) lintas channel tanpa konfirmasi pengguna.
3. **Verifikasi & Pelaporan:**
   - Pastikan status bridge WhatsApp `ready: true` sebelum mengirim; jika `detached Frame`, restart daemon `com.viper.whatsapp-autoreply`.
   - Laporkan ID pesan dan waktu pengiriman (WIB) untuk setiap channel yang berhasil dikirim.
