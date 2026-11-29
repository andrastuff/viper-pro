---
name: finance-transfer-reconciler
description: "Gabungkan notifikasi transfer dari Gmail (Permata, Mandiri, Pivot, Paper.id) dan bukti transfer di grup WhatsApp Finance/Investment menjadi tabel rekonsiliasi harian."
version: 1.0.0
tags: ["finance", "reconciliation", "gmail", "whatsapp"]
---

# finance-transfer-reconciler SOP

# Rekonsiliasi Transfer Harian

Tujuan: mencocokkan notifikasi transaksi dari Gmail dengan bukti transfer di grup WhatsApp.

## Alur
1. **Gmail (baca-saja):** cari email transaksi/transfer 24–48 jam terakhir (`gmail_search` untuk Permata, Mandiri, Pivot, Paper.id, BCA, BNI) lalu baca detail nominal, pengirim/merchant, dan jamnya (`gmail_read`).
2. **WhatsApp (baca-saja):** baca pesan hari ini di grup keuangan/investasi yang disebut pengguna (atau dari bridge/cache `all-chats-<YYYY-MM-DD>.json` bila relevan).
3. **Cocokkan & Susun Tabel:**
   - Sumber | Waktu | Pihak/Keterangan | Nominal | Status Cocok (Email + WA / Hanya Email / Hanya WA)
4. Tandai item yang belum punya pasangan atau butuh verifikasi. Jangan melakukan transaksi atau mengirim konfirmasi pembayaran tanpa persetujuan pengguna.
