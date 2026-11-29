---
name: narrated-slideshow
description: Optional narrated slideshow composer using supplied workspace images, scene captions and custom colors. Not a general animation generator. Prefer managed Python or other tools when the requested result does not fit a slideshow.
version: 2.1.0
tags: [slideshow, narration, composition]
---

# Narrated Slideshow — optional composition recipe

Use only when the user wants an illustrated/narrated slideshow. This skill is not the default route for every video request. Character animation, running, chasing, rigging, 3D or other scene generation needs a suitable generator or custom project code through the managed Python tools. Do not substitute a text slideshow for an animation request. A missing skill never forbids exploring another implementation.

Composition is flexible: optional `scenes` supplies up to 12 existing workspace images and captions; `palette` overrides `bg`, `accent`, `text` colors with #RRGGBB. Scenes share the verified audio duration and use restrained image motion. Title is optional. No forced AI STUDIO badge, footer, card frame or decorative equalizer. Supplied images do not become animated characters automatically.

1. Read this skill's current revision and JSON input schema. Verify the narration text and obtain approval for execution. Edge TTS sends that text to an external speech service; do not send credentials or unrelated content.
2. Parameters: `text` (1–2000 characters), `title` (up to 160), `voice`, `aspect_ratio` (`9:16`, `16:9`, `1:1`), `theme`, and `rate` (−50% to +50%). Use `timeoutMs: 120000` for rendering. Audio/video duration is limited to 60 seconds; keep narration short.
3. Call `skill_execute` with the exact revision. Missing input, invalid audio duration or failed encoding returns an error; never claim success from a partial file.
4. The result contains `artifact.path`, `mediaType` and `sizeBytes` for a verified MP4 inside the configured workspace. No public URL is provided. The internal media transport requires a host capability token; it is not a browser URL. Do not invent localhost links or claim inline playback without an authenticated host artifact integration.

Captions use provider sentence boundaries; if unavailable, the output identifies full-text timing. Fonts support Windows and Linux with a fallback. Verify the produced frames against the user's requested visual style rather than equating a valid MP4 with a satisfactory result.

Operator setup: `npm run setup:python -- --video` installs pinned dependencies in this repo's `.venv`. FFmpeg comes from imageio-ffmpeg. No automatic dependency installation occurs inside this skill. Python runs natively and requires approval; it is disabled when `VIPER_SANDBOX_REQUIRE_DOCKER=true` until a container skill runtime is implemented.

Rendering and encoder-failure handling are tested offline using a generated WAV fixture. Live external TTS availability and authenticated browser video delivery require separate verification.

## Kapan dipakai dan kapan tidak
Cocok: presentasi ilustrasi bernarasi dari gambar yang sudah ada (maks 12 adegan, 60 detik). Tidak cocok: animasi karakter, video berdurasi panjang, atau rekam layar (`screen-record`).

## Persiapan sebelum dijalankan
- Pastikan semua gambar ada di workspace dan jalurnya benar; sebut yang hilang.
- Tulis narasi 1-2.000 karakter dalam bahasa suara yang dipilih; angka dan singkatan ditulis cara baca ("dua puluh persen") agar TTS tidak salah ucap.
- **Narasi dikirim ke layanan TTS eksternal**: jangan menyertakan rahasia atau data pribadi; minta persetujuan pengguna atas teks yang persis dikirim.

## Verifikasi hasil
- `artifact.path` ada dan `sizeBytes` wajar; durasi <= 60 detik.
- Bila ffmpeg tersedia, ambil satu-dua frame untuk memastikan gambar dan teks terbaca; bila tidak, katakan "isi belum diperiksa secara visual".
- Jangan menyatakan berhasil dari berkas parsial; ulangi hanya setelah memperbaiki penyebabnya (teks terlalu panjang, gambar rusak).

## Kasus tepi
- TTS tidak tersedia/offline: laporkan dan tawarkan video tanpa suara atau narasi tertulis.
- Aspek rasio berbeda dengan gambar: gambar dipangkas/diberi latar; konfirmasi bila penting.
