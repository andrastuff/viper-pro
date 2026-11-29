---
name: brand-kit
description: Ekstrak identitas brand dari website (nama, deskripsi, logo PNG termasuk dari SVG, palet warna dari CSS dan logo, warna video yang lolos uji kontras, font, gaya video yang cocok) menjadi brand.json + kartu preview, agar semua video, deck, dan desain konsisten tanpa diatur ulang.
version: 1.0.0
tags: [brand, logo, colors, design, video, marketing]
---

# Brand Kit

## Kapan dipakai
Sebelum membuat video/desain untuk sebuah brand yang belum punya `brand/<domain>/brand.json` di workspace, atau saat pengguna bilang "ikuti warna/logo website kami".

## Alur
1. `skill_execute` dengan `{"url": "deeportal.tech"}`.
2. **Tunjukkan `preview.png` ke pengguna** dan minta konfirmasi: logo benar? warna utama/aksen sesuai? Warna dari CSS bisa salah ambil (mis. merah tombol hapus jadi aksen). Perbaiki dengan mengedit `brand.json` (`colors.accent`, dll.), bukan dengan menjalankan ulang.
3. Pakai di video: `"brandKit": "brand/<domain>/brand.json"` pada `remotion-video` (warna, logo, footer domain, gaya). Field `brand` eksplisit menimpa isi kit.

## Isi brand.json
`name`, `domain`, `url`, `description`, `logo` (PNG transparan bila sumbernya SVG/PNG transparan), `logoSource`, `colors` {primary, accent, background, background2, text, muted}, `palette` (≤8 warna), `fonts` (≤4, tanpa font sistem/monospace), `style` (saran: `scrapbook` untuk brand berwarna cerah, `corporate` untuk yang gelap/serius).

## Aturan warna
- Primary: variabel CSS `--primary`/`--brand` bila ada, lainnya warna jenuh yang paling sering dipakai (logo didahulukan).
- Accent: warna jenuh dengan hue berbeda ≥40°; bila tidak ada, kuning hangat atau pink. Kontras aksen terhadap latar gelap minimal 3:1.
- Latar video gelap diturunkan dari primary agar tetap terasa "brand".
