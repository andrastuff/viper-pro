---
name: brand-asset-generator
description: Ilustrasi on-brand dengan Gemini image (latar video, stiker dan props PNG transparan lewat green screen, ilustrasi spot) memakai palet dari brand kit, untuk video Remotion (backdrop, decor), deck, dan postingan sosial. Tanpa teks/logo di gambar.
version: 1.0.0
tags: [image-generation, illustration, sticker, brand, gemini, video]
---

# Brand Asset Generator

## Kapan dipakai
Video atau desain butuh visual khas yang tidak ada di website: latar meja/ruang kerja bergaya ilustrasi, stiker (kopi, roket, koin, gembok), props flat-lay, ilustrasi konsep. Untuk tampilan produk, pakai screenshot asli (`web-screenshot`), bukan gambar buatan.

## Alur
1. Pastikan ada brand kit (`brand-kit`) agar warnanya cocok; kirim `brandKit`.
2. Panggil per jenis:
   - `{"kind": "background", "subject": "meja kerja biru dilihat dari atas dengan kopi dan tanaman di tepi", "aspect": "9:16", "brandKit": "..."}` → pakai sebagai `backdrop` di remotion-video.
   - `{"kind": "sticker", "subject": "roket kecil", "count": 2}` → PNG transparan → `decor` di remotion-video (`{"path": ..., "x": 0.75, "y": 0.62, "width": 0.18, "rotate": 12}`).
   - `prop` untuk benda flat-lay; `illustration` untuk ilustrasi konsep.
3. Lihat hasilnya sebelum dipakai; tolak gambar dengan teks acak, tangan/wajah aneh, atau logo palsu.

## Catatan
- Model: `gemini-3.1-flash-image` → `gemini-2.5-flash-image` → `gemini-3-pro-image` (pindah otomatis bila kuota habis). **Pembuatan gambar Gemini membutuhkan billing aktif di Google AI Studio**; tanpa billing, skill gagal dengan pesan yang jelas.
- Jangan meminta gambar yang meniru merek, karakter, atau karya pihak lain; jangan menaruh logo pihak ketiga.
