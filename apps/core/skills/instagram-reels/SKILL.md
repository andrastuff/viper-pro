---
name: instagram-reels
description: Publikasi Reel ke akun Instagram bisnis/kreator lewat Graph API resmi (unggah langsung dari file lokal, tanpa hosting) dan baca insights Reel (views, reach, rata-rata durasi tonton, like, komentar, share, simpan, engagement rate) untuk belajar hook mana yang berhasil.
version: 1.0.0
tags: [instagram, reels, social, publish, analytics, marketing]
---

# Instagram Reels

## Kapan dipakai
Setelah video jadi (`remotion-video`) dan pengguna ingin memposting atau menjadwalkannya, atau saat menanyakan performa Reels.

## Persiapan (sekali)
Akun Instagram **bisnis/kreator** yang terhubung ke Halaman Facebook, aplikasi Meta dengan izin `instagram_basic`, `instagram_content_publish`, `instagram_manage_insights` (dan `pages_read_engagement`). Isi di `.env` lalu tambahkan keduanya ke `VIPER_SKILL_ENV_ALLOWLIST`:
- `INSTAGRAM_ACCESS_TOKEN` (long-lived token), `INSTAGRAM_USER_ID` (ID numerik akun IG).
- Opsional `INSTAGRAM_GRAPH_HOST=graph.instagram.com` bila memakai Instagram Login, bukan Facebook Login.
Jangan pernah menampilkan token di chat.

## Alur publikasi (wajib persetujuan)
1. `{"action": "check"}` → pastikan username akun yang benar.
2. Siapkan caption (lihat `reels-copywriter`): hook di baris pertama, maksimal 2.200 karakter, maksimal 30 hashtag (disarankan 3–8 yang relevan).
3. `{"action": "publish", "video": "output/video/x.mp4", "caption": "..."}` **tanpa** `confirm` → skill mengembalikan rencana. Tunjukkan ke pengguna: video, caption, akun.
4. Hanya setelah pengguna menjawab ya secara eksplisit untuk video dan caption itu: panggil lagi dengan `"confirm": true`. Hasil: `permalink`.
5. Menjadwalkan: Graph API tidak menjadwalkan Reel; pakai `schedule_followup` Viper untuk menjalankan langkah 4 pada waktunya (persetujuan tetap diminta sebelumnya).

## Insights
- `{"action": "insights"}` → 5 Reel terakhir; `{"action": "insights", "mediaId": "..."}` untuk satu Reel.
- Bandingkan `ig_reels_avg_watch_time` (retensi), `views`, `shares`, `saved`, dan `engagement_rate_pct`; simpulkan hook/format yang menang dan pakai untuk naskah berikutnya. Data insights baru stabil ±24–48 jam setelah posting.

## Spesifikasi video
MP4 H.264 + AAC, 9:16 (1080×1920), 3–90 detik untuk distribusi Reels terbaik, ≤ 300 MB. Hasil `remotion-video` dengan `format: "9:16"` sudah memenuhi.
