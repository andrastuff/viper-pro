---
name: ui-visual-qa
description: "Periksa tampilan UI di browser sebelum menyatakan perubahan selesai: screenshot, cek logo/teks/kontras, mode terang dan gelap, laporan jujur apa yang diperiksa."
version: 2.0.0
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


## Rules
- Ambil screenshot sebelum dan sesudah perubahan di output/qa/ dengan nama yang jelas (before-/after-), uji dua lebar: desktop (sekitar 1280 px) dan mobile (sekitar 375 px), dan periksa konsol browser untuk error bila browser_session tersedia. Bila browser_screenshot gagal, coba browser_session_open lalu browser_session_screenshot, kemudian screencapture (skill screen-record) sebagai cadangan.

## Pitfalls
- Penyebab EXECUTION_FAILED pada browser_session_open ke http://localhost:3100 (diverifikasi 2026-11-27): penjaga SSRF di apps/core/src/browser/guard.ts memblokir alamat privat/loopback dengan sengaja. Browser sendiri sehat (https://example.com terbuka dan screenshot berhasil). Jangan mengulang panggilan localhost. Untuk QA UI lokal pakai skill computer-use (open_url + capture di browser pengguna) atau screencapture, jangan menonaktifkan guard.
- browser_session_open dan browser_screenshot tercatat gagal di ledger (EXECUTION_FAILED). Jangan ulangi panggilan identik: ganti jalur tangkapan (sesi browser, headless, atau screencapture) dan sebutkan jalur yang dipakai di laporan.

## Format laporan
```
Halaman: /chat (mode terang & gelap, 1280 px & 375 px)
Bukti: output/qa/before-chat-1280.png, after-chat-1280.png, after-chat-375-dark.png
Diperiksa: badge konteks (cincin terlihat, tidak terpotong), tooltip, menu klik, kontras gelap
Temuan: [Medium] pada 375 px teks "47k / 1.0M" tertutup tombol lain -> disembunyikan di <sm (disengaja?)
Tidak diperiksa: Safari, layar sentuh
```

## Daftar periksa tambahan
- Teks panjang/berbahasa Indonesia dan Inggris tidak meluap atau terpotong tanpa elipsis.
- Skeleton/loading dan keadaan kosong terlihat wajar.
- Animasi tidak mengganggu (hormati `prefers-reduced-motion` bila ada).
- Tombol berikon punya nama aksesibel (`aria-label`).
- Tidak ada layout shift saat konten dimuat.

## Kasus tepi
- Tidak ada browser yang dapat dipakai: nyatakan "belum diverifikasi secara visual" dan berikan 3-5 langkah cek manual yang spesifik.
- Perbedaan kecil antara screenshot: sebut bagian yang berubah; jangan menyimpulkan "sama" dari tampilan sekilas.

## Skill terkait
`computer-use`, `screen-record`, `dogfood`, `desktop-capture-readonly`.
