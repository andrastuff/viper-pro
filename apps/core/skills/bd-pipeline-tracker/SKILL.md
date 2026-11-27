---
name: bd-pipeline-tracker
description: "Rekap progres prospek BD SaaS (Existing, Hot Prospect, Done, kendala) dari laporan harian WhatsApp ke file spreadsheet XLSX/CSV di output/ untuk pelacakan mingguan/bulanan."
version: 1.0.0
tags: ["bd-saas", "pipeline", "spreadsheet"]
---

# bd-pipeline-tracker SOP

# Pelacak Pipeline BD SaaS

Tujuan: mengekstrak data prospek dari laporan harian grup `Duluin BD SaaS Daily Report` ke file rekap `output/bd-pipeline-<YYYY-MM>.xlsx` (atau `.csv`).

## Alur
1. Ambil data laporan harian dari `$HOME/Library/Application Support/viper-whatsapp/all-chats-<YYYY-MM-DD>.json` (grup `120363430992859380@g.us`).
2. Ekstrak per tanggal & PIC (Abe, Junet, Wafa, dll.):
   - Tim, PIC, Target, ACT, ACH (%)
   - Nama Klien/Prospek, Kategori (`Existing`, `Done`, `Hot Prospect`), Nominal (Rp), Catatan/Kendala
3. Gunakan Python (`openpyxl` / `pandas` di managed environment) atau `office-docs` untuk menulis/memperbarui file di `output/`.
4. Publikasikan file hasil dengan `artifact_publish` sebelum menyebutkannya ke pengguna.
5. Jangan mengarang nominal atau status prospek yang tidak tertulis di laporan.
