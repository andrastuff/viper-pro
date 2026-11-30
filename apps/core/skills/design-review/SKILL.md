---
name: design-review
description: "Wajib-gate kualitas visual: nilai desain/gambar yang dihasilkan terhadap rubrik, bandingkan berdampingan dengan referensi, dan iterasi minimal sampai skor lulus sebelum dianggap selesai. Mencegah \"ada teks & tidak tumpang tindih\" disalahartikan sebagai \"bagus\"."
version: 1.0.0
tags: ["design", "image", "review", "qa", "visual"]
---

# design-review SOP

# design-review

Gerbang wajib kualitas sebelum pekerjaan visual apa pun dianggap selesai. Tujuannya: memastikan hasil dinilai sebagai DESAIN, bukan sekadar "gambar yang ada teksnya dan tidak tumpang tindih".

## Kapan dipakai
Wajib untuk: poster/banner/story IG, thumbnail, kartu, slide, diagram, mockup UI, dan gambar apa pun yang akan diserahkan ke pengguna. Tidak dipakai untuk pengolahan gambar fungsional (crop, konversi format, OCR) kecuali hasilnya akan dinilai estetika.

## Alur wajib (jangan lewati)
1. BUAT → render/ekspor ke file PNG/JPG di output/.
2. LIHAT → panggil os_image_read pada hasilnya (full + crop area penting di resolusi penuh). JANGAN menyimpulkan "bagus" hanya dari ukuran file, pesan sukses render, atau metadata.
3. BANDINGKAN → jika ada referensi (dari pengguna atau brand), buat gambar side-by-side dengan scripts/compare.py lalu lihat hasilnya dengan os_image_read. Tanpa referensi, tetap buat daftar kritik visual.
4. NILAI → beri skor 0–3 per dimensi (total maksimal 18). Catat bukti per skor.
5. PUTUSKAN → total < 13 ATAU ada dimensi bernilai 0–1 = WAJIB iterasi (minimal total 13 dan tidak ada 0–1 sebelum boleh selesai). Iterasi maksimal 3 kali; jika masih gagal, laporkan jujur dan minta aset/batasan dari pengguna, JANGAN menulis "sudah bagus".

## Rubrik (6 dimensi, skor 0–3)
1. Hierarki — elemen terpenting (judul/CTA) paling menonjol; mata tahu harus baca apa dulu. 3 = jelas dalam 2 detik.
2. Kontras & keterbacaan — teks terbaca di atas latar; periksa area terang-gelap. 3 = semua teks mudah dibaca.
3. Jarak & kesejajaran (spacing/alignment) — margin konsisten, elemen tidak berdesakan/miring tak sengaja, grid rapi. 3 = ritme konsisten.
4. Warna & konsistensi — palet terbatas (2–3 warna + netral), sesuai brand/referensi. 3 = harmonis & sesuai brand.
5. Tipografi — maksimal 2 keluarga font, skala konsisten, tidak campur gaya. 3 = disiplin.
6. Kerealistisan & kredibilitas — TIDAK boleh pakai data dummy yang terlihat asli (nama/angka/jam/avatar palsu) kecuali pengguna memberinya; aset brand asli (logo/screenshot) lebih disukai daripada tiruan. 3 = aset asli atau ilustrasi netral yang dikonfirmasi.

## Aturan anti-jebakan (dari kegagalan nyata kemarin)
- "Ada teksnya, tidak tumpang tindih, emoji muncul" BUKAN bukti bagus. Itu cek teknis, bukan review desain.
- Logo teks polos ≠ logo brand asli. Tandai sebagai dimensi 6 bernilai rendah dan tawarkan versi dengan aset asli.
- Emoji campuran (🕘💼✍️🔎) merusak konsistensi. Ganti dengan ikon satu gaya/tidak berwarna, atau tanpa ikon.
- Layar/mockup yang terlalu penuh = nilai jarak rendah. Kurangi elemen, fokus satu pesan.

## Laporan akhir (ringkas, ada bukti)
Tulis: skor per dimensi (mis. "Hierarki 3, Kontras 2, …"), 2–3 temuan spesifik teratas, dan pernyataan jujur LULUS/BELUM LULUS. Jika iterasi, sebutkan apa yang diubah antar-versi.

## Menjalankan skrip
- compare.py dipakai lewat python_execute (environment dengan Pillow), bukan langsung dryrun: `subprocess.run([sys.executable, SCRIPT, HASIL, REFERENSI, OUT_PNG])`. Selftest: tambahkan `--selftest`.
- Simpan output perbandingan di output/design-review/.
