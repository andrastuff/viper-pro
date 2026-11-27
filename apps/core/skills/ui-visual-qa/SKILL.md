---
name: ui-visual-qa
description: "Periksa tampilan UI di browser sebelum menyatakan perubahan selesai: screenshot, cek logo/teks/kontras, mode terang dan gelap, laporan jujur apa yang diperiksa."
version: 1.0.0
tags: ["ui", "qa", "screenshot", "frontend"]
---

# ui-visual-qa SOP

# UI Visual QA

Gunakan setelah mengubah komponen UI (logo, layout, warna, modal) dan sebelum menyatakan selesai.

## Alur
1. **Pastikan app berjalan.** Cek port dev (`lsof -i :3000`) atau jalankan dev server sebagai job latar. Jangan menebak URL; baca dari output server.
2. **Buka halaman yang terdampak.** Pakai skill `computer-use` (accessibility tree + screenshot) atau Playwright via managed Python bila terpasang. Simpan screenshot ke `output/qa/`.
3. **Periksa daftar ini:**
   - Elemen baru muncul di tempat yang benar dan tidak terpotong.
   - Gambar/logo termuat (tidak ikon rusak), proporsi terjaga, tajam di ukuran tampil.
   - Teks terbaca; kontras cukup di mode **terang dan gelap**.
   - Status interaktif: hover, fokus keyboard, disabled, loading, error.
   - Modal: terbuka, tertutup dengan Esc, fokus kembali ke pemicu.
   - Lebar sempit (sekitar 375 px) tidak merusak layout.
4. **Bandingkan dengan lampiran pengguna** bila ada screenshot referensi di `input/`.
5. **Laporkan jujur:** apa yang benar-benar dilihat, apa yang tidak bisa diperiksa (mis. dev server mati, tidak ada akses browser). Jangan menulis "terlihat bagus" tanpa screenshot.

## Aturan
- Tanpa akses browser, katakan "belum diverifikasi secara visual" dan berikan langkah cek manual singkat.
- Jangan mengubah kode selama QA kecuali pengguna meminta perbaikan; catat temuan dulu.
- Hapus file sementara; simpan hanya screenshot yang berguna.

## Pitfall
- Aset di `public/` tersimpan di cache browser; lakukan hard reload setelah mengganti gambar.
- Logo `currentColor` tampak hilang di mode gelap bila warna teks tidak diwarisi.
