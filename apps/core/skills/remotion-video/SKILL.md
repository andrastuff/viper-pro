---
name: remotion-video
description: Video animasi kelas agensi dengan Remotion (React), gaya corporate atau scrapbook (meja ilustratif, buku catatan, screenshot berselotip, stiker, checklist), untuk promosi, iklan, Reels/TikTok/Shorts, peluncuran produk, dan konten sosial. Tipografi kinetik per kata, angka yang menghitung naik, grafik batang yang tumbuh, caption karaoke ala Reels, screenshot produk asli, outro CTA dengan logo berdenyut, transisi (slide, wipe, flip, iris, clock-wipe), narasi Gemini TTS, musik yang mengecil otomatis saat narasi, dan loudness −14 LUFS. Pilih skill ini untuk video marketing/sosial; video-producer untuk laporan/presentasi sederhana yang cepat.
version: 2.0.0
tags: [video, remotion, react, motion-graphics, reels, tiktok, marketing, tts, gemini]
---

# Remotion Video (motion graphics)

## Kapan dipakai
| Permintaan | Skill |
|---|---|
| Video promosi, iklan, Reels/TikTok/Shorts, peluncuran produk, teaser, konten sosial, "yang keren/animasi" | **remotion-video** |
| Ringkasan laporan, executive summary internal, presentasi bernarasi, render cepat banyak slide | `video-producer` |
Keduanya memakai storyboard yang hampir sama; untuk ragu, pakai remotion-video.

## Pipeline konten (skill pendukung)
1. `brand-kit` → `brand/<domain>/brand.json` (logo, warna, gaya) — sekali per brand, tunjukkan preview ke pengguna.
2. `web-screenshot` → screenshot asli desktop/HP + mockup (bahan `image`, `visual.image`, `walkthrough`).
3. `reels-copywriter` → 5 hook, naskah lisan, teks layar, caption, hashtag.
4. `brand-asset-generator` (opsional, butuh billing Gemini) → `backdrop` dan stiker `decor`.
5. **remotion-video** (skill ini) → video.
6. `instagram-reels` → publikasi setelah persetujuan eksplisit, lalu insights untuk konten berikutnya.

## Alur kerja (wajib berurutan)
1. **Tanyakan rasio (wajib) bila belum disebut**: 9:16 (Reels/TikTok/Shorts/Story/Status WA), 16:9 (YouTube/website/presentasi), 1:1 (feed persegi), 4:5 (feed Instagram/Facebook). "Reels/TikTok/Shorts" berarti 9:16 tanpa bertanya lagi. Dalam pertanyaan yang sama pastikan: tujuan (awareness, leads, penjualan), penonton, durasi, CTA (URL/WA/promo), dan bahasa. Skill menolak render tanpa `format`.
2. **Bahan nyata, bukan karangan.**
   - Logo dan warna brand dari website pengguna: `/logo.png`, `og:image`, favicon besar; SVG dikonversi ke PNG; warna utama dari CSS/logo → `brand`.
   - **Screenshot asli** produk/halaman (jauh lebih meyakinkan daripada kartu teks): Chrome headless
     `"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --hide-scrollbars --window-size=1080,1920 --virtual-time-budget=8000 --screenshot=input/hal-1.png https://...`
     (pakai `1280,800` untuk 16:9). Buang hasil yang hampir kosong (<30 KB), halaman login, error, atau banner cookie. Tampilkan dengan `image` + `fit: "contain"` (UI terbaca) atau `cover` + `motion` (suasana).
   - Klaim dan angka hanya dari sumber yang sudah dibaca (halaman, meta tag, data pengguna); jangan mengarang statistik. Tanpa angka, pakai `bullets`/`title`, bukan `stat`.
3. **Naskah dulu, tampilkan ke pengguna.** Tempo ≈ 2,3 kata/detik (Bahasa Indonesia):
   | Durasi | Kata narasi | Scene |
   |---|---|---|
   | 15 dtk | 30–35 | 3–4 |
   | 30 dtk | 60–70 | 5–7 |
   | 60 dtk | 120–140 | 8–12 |
   **Struktur retensi:**
   - **0–3 dtk = hook**: pertanyaan masalah ("Capek ganti-ganti aplikasi?"), angka mengejutkan, atau hasil akhir dulu. **Jangan buka dengan logo/nama perusahaan** (logo sudah tampil kecil di pojok).
   - **Isi**: satu manfaat per scene, 3–6 dtk per scene; ganti visual tiap 2–4 dtk (scene baru, screenshot lain, angka/grafik).
   - **Penutup**: satu CTA jelas (`cta` dengan URL/nomor besar) + tagline. Bila bisa, kalimat terakhir menyambung ke hook agar video terasa looping.
   - Teks layar maks 6–8 kata per judul; detail ada di narasi, bukan di layar.
   **Naskah gaya lisan:** kalimat pendek, kata sehari-hari ("ngurus", "kencang"), tanda tanya/seru untuk intonasi, koma untuk jeda. **Ejaan ucapan:** angka ditulis kata ("dua puluh tiga persen", "satu koma sembilan lima juta"; di layar tetap "+23%"), singkatan dieja ("A-I", "C-R-M"), URL diucapkan ("deeportal titik tech").
4. **Storyboard** ke `input/<slug>-remotion.json` (format di bawah), lalu `skill_execute` dengan `{"storyboard": "input/<slug>-remotion.json"}` dan `timeoutMs` 1800000. Pemakaian pertama memasang Remotion + Chrome Headless (±1–3 menit, butuh internet); berikutnya langsung render.
5. **QC wajib sebelum menyerahkan**:
   - `warnings` kosong? Fallback TTS = suara offline macOS; sampaikan ke pengguna apa adanya.
   - Ada audio narasi (`tts` tidak kosong) dan `resolution` sesuai rasio.
   - Durasi sesuai target (±15%); bila jauh lebih panjang, pangkas naskah (jangan mempercepat suara).
   - Ambil minimal 4 frame (hook, tengah, bukti, CTA: `ffmpeg -ss <dtk> -i video -frames:v 1 f.jpg`) dan benar-benar lihat: teks tidak terpotong, caption tidak menutupi angka/CTA, screenshot terbaca, logo terbaca.
   - Laporkan juga apa yang belum diperiksa (misalnya audio belum didengar).
6. Publikasikan `video` dengan `artifact_publish`; sebut rasio, durasi, suara, dan `githubRun` bila dirender di GitHub.

## Format storyboard
```json
{
  "title": "Deeportal Reels", "format": "9:16", "footer": "deeportal.tech",
  "voice": "Kore", "voiceStyle": "energik namun profesional, jelas, seperti presenter iklan teknologi; bahasa Indonesia",
  "captions": "karaoke", "transition": "fade",
  "brand": {"primary": "#2F6BFF", "accent": "#F5B700", "background": "#0B1324", "background2": "#13284B", "logo": "input/logo.png"},
  "music": "input/musik-berlisensi.mp3",
  "scenes": [
    {"narration": "Kelola semua platform bisnis dengan satu login.", "visual": {"type": "title", "kicker": "Deeportal", "heading": "Satu Login, Delapan Platform", "subheading": "Ekosistem bisnis Asia Tenggara"}},
    {"narration": "...", "visual": {"type": "stat", "heading": "Dipercaya bisnis", "stats": [{"value": "1.250", "label": "Bisnis aktif"}, {"value": "+23%", "label": "Pertumbuhan"}]}, "transition": "slide"},
    {"narration": "...", "visual": {"type": "chart", "heading": "Pengguna per kuartal", "unit": "ribu pengguna", "data": [{"label": "Q1", "value": 120}, {"label": "Q4", "value": 340}]}, "transition": "wipe"},
    {"narration": "...", "visual": {"type": "bullets", "heading": "Kenapa kami", "items": ["...", "...", "..."]}},
    {"narration": "...", "visual": {"type": "image", "path": "input/produk.jpg", "motion": "zoom-in", "caption": "Dashboard"}},
    {"narration": "...", "visual": {"type": "quote", "text": "...", "author": "Klien"}},
    {"narration": "Coba gratis hari ini di deeportal titik tech.", "visual": {"type": "cta", "heading": "Mulai sekarang", "subheading": "Gratis 14 hari", "action": "deeportal.tech"}, "transition": "iris"}
  ]
}
```

### Gaya (`style`)
| `style` | Tampilan | Cocok untuk |
|---|---|---|
| `scrapbook` | meja kerja berwarna brand dilihat dari atas (kopi, tanaman, pena, kertas, kilau), buku catatan terbuka: halaman kiri screenshot berselotip (`visual.image`) atau logo, halaman kanan pesan (stiker angka pink, checklist hijau, tombol URL), kotak hook putih di atas | Reels/TikTok promosi produk digital, SaaS, edukasi santai |
| `corporate` (default) | latar gradien gelap dengan cahaya bergerak, tipografi kinetik besar | laporan, B2B serius, peluncuran formal |
Brand kit menyarankan gaya (`style`); parameter eksplisit menang.

### Field umum setiap scene
- `visual.hook`: teks kotak putih di atas (janji scene; ≤12 kata). Sangat disarankan di scene pertama.
- `visual.image`: screenshot pendamping (workspace) — di scrapbook ditempel di halaman kiri.

### Jenis visual
| `type` | Field | Animasi |
|---|---|---|
| `title` | `kicker`, `heading`, `subheading` | kata muncul satu per satu (spring + blur), garis aksen tumbuh |
| `stat` | `heading`, `stats` (1–3 × `{value,label}`) atau `value`+`label`, `caption` | angka menghitung naik ("1.250", "+23%", "Rp84 M", "4,8") |
| `chart` | `heading`, `unit`, `data` (≤8 × `{label,value,display?}`), `highlight` (indeks) | batang tumbuh berurutan, nilai menghitung, batang tertinggi diberi warna aksen |
| `bullets` | `heading`, `items` (≤6, ≤8 kata) | poin bernomor masuk bergantian |
| `image` | `path`, `fit` (`cover`/`contain`), `motion` (`zoom-in`, `zoom-out`, `pan-left`, `pan-right`, `none`), `caption`, `heading` | Ken Burns halus; `contain` untuk screenshot/grafik |
| `quote` | `text`, `author` | kata menyala bergantian |
| `cta` | `heading`, `subheading`, `action` (URL/nomor/promo) | logo pop-in, tombol berdenyut, bunyi ding |
| `walkthrough` | `path` (screenshot; `fullPage` untuk halaman panjang), `device` (`browser`/`phone`), `url` (bar alamat), `scroll` (0–1), `clicks` [{x, y, at}] (pecahan layar, detik), `heading` | layar asli dalam bingkai, menggulir halus, kursor bergerak dan mengklik dengan riak + bunyi klik |
| `kinetic` | `text` (default: narasi), `accent` (kata yang diwarnai) | kata-kata besar muncul satu per satu mengikuti suara; tanpa caption ganda |

Transisi per scene: `fade`, `slide`, `slide-up`, `wipe`, `flip`, `clock-wipe`, `iris`, `none`. `captionText` (per scene): teks caption bila berbeda dari narasi, mis. narasi "a-p-i titik deeportal titik tech" → caption "api.deeportal.tech". Scene tanpa narasi tampil `duration` detik (default 3,5); `minDuration` memperpanjang scene padat.

## Latar dan dekorasi kustom
- `backdrop`: gambar workspace sebagai latar semua scene non-foto (misalnya hasil `brand-asset-generator` kind `background`).
- `decor`: ≤8 stiker/props PNG transparan di setiap scene: `[{"path": "input/assets/sticker-1.png", "x": 0.72, "y": 0.6, "width": 0.2, "rotate": 10}]`; jangan menutupi teks atau caption (zona bawah 25%).

## Efek suara (`sfx`, default aktif)
Disintesis dengan ffmpeg (tanpa sampel pihak ketiga): whoosh di setiap transisi, pop saat poin/stiker/angka muncul, klik pada `walkthrough`, ding pada CTA. Matikan dengan `"sfx": false` untuk video formal.

## Suara, caption, musik
- Urutan suara (selalu SATU suara untuk seluruh video): Gemini TTS `gemini-3.8-flash-tts` → `gemini-3.8-flash-lite-tts` (kuota terpisah) → **Edge neural Indonesia** (`id-ID-GadisNeural` perempuan / `id-ID-ArdiNeural` pria, mengikuti jenis kelamin suara Gemini yang dipilih; natural, gratis, butuh internet) → suara offline macOS (Damayanti, cadangan terakhir). `ttsModel` di kembalian menyebut mesin yang dipakai. Suara: `Kore` (tegas), `Charon` (informatif, pria), `Puck` (ceria, cocok sosial), `Sulafat` (hangat), `Fenrir` (bersemangat). `voiceStyle` adalah arahan dan tidak dibacakan.
- `captions`: `karaoke` (default; kata yang diucapkan menyala, terbaik untuk Reels yang ditonton tanpa suara), `block`, `off`. File `.srt` selalu dibuat kecuali `off`.
- `music`: hanya file berlisensi milik pengguna (atau backsound sederhana yang dibuat sendiri dengan ffmpeg); jangan mengunduh musik tanpa izin. Volume 0,12–0,18; otomatis turun ±70% saat narasi.
- **Area aman Reels/TikTok**: UI aplikasi menutupi ±150 px atas dan ±250 px bawah pada 1080×1920; template sudah menaruh label/logo dan caption di luar zona itu. Jangan menaruh teks penting di tepi atas/bawah lewat screenshot.

## Render
- Default di **GitHub Actions** bila `VIPER_VIDEO_RENDER_REPO` di-set (workflow `github/render-remotion.yml` harus ada di branch default repo privat itu); narasi tetap dibuat di laptop, tidak ada secret di GitHub. `renderOn: "local"` untuk render di laptop (lebih cepat untuk 4K).
- Hasil: `.mp4` H.264 (CRF 17, 4K CRF 20) + AAC 192 kbps, −14 LUFS, `+faststart`; `.jpg` thumbnail; `.srt`.

## Catatan
- Lisensi Remotion: gratis untuk individu dan perusahaan ≤3 karyawan; perusahaan lebih besar memerlukan Remotion Company License (remotion.pro). Sampaikan bila pengguna merender untuk perusahaan besar.
- Font Plus Jakarta Sans diambil dari Google Fonts saat render (butuh internet).
