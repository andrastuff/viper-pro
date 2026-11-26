---
name: godot-3d-video
description: "Render cinematic 3D animated videos (e.g. 9:16 TikTok stories) using Godot 4 CLI Movie Maker (--write-movie), procedural/PBR environments, and FFmpeg TTS + subtitles."
version: 1.0.0
tags: [godot, 3d, video, animation, tiktok, ffmpeg]
parameters:
  type: object
  properties: {}
---

# Godot 4 3D Video Pipeline (`--write-movie`)

Gunakan skill ini saat diminta membuat animasi 3D, cerita pendek TikTok (`9:16`), atau cutscene 3D sinematik apabila binary Godot (`VIPER_GODOT_EXECUTABLE` atau `C:\Tools\Godot\Godot_v4.7.2-stable_win64_console.exe`) tersedia di mesin pengguna.

## Prinsip Kualitas Visual

1. **Pakai Executable Console (`*_console.exe`) di Windows**
   Selalu panggil `Godot_v4.7.2-stable_win64_console.exe` agar stdout/stderr, log shader, dan exit code tertangkap jelas.
2. **Atmosfer & Pencahayaan PBR Sinematik**:
   - Gunakan `WorldEnvironment` dengan `ProceduralSkyMaterial` / `PhysicalSkyMaterial`, **ACES Filmic Tonemap**, `volumetric_fog` atau `fog` jarak bertingkat, `ssao` (jika renderer `forward_plus`), serta `glow` dengan **threshold `>= 1.05`** (agar kulit/baju terang tidak meledak putih, hanya elemen `emission` seperti api/kunang-kunang/timun emas yang berpendar).
   - Gunakan `NoiseTexture2D` (`FastNoiseLite`) sebagai `albedo` / `roughness` / `normal_texture` pada tanah, kayu, batu, dan kulit raksasa agar permukaan tidak tampak seperti plastik polos.
   - Gunakan `MultiMeshInstance3D` untuk menebar ratusan/ribuan rumput, pakis, dan partikel kunang-kunang bergoyang angin dengan biaya rendah.
3. **Karakter & Gerakan Halus**:
   - Jika memiliki aset `.glb` ber-rig (Quaternius / Mixamo / CC0), muat langsung ke scene.
   - Jika membangun karakter secara prosedural dalam GDScript, gunakan hierarki **multi-sendi** (pinggul, dada, leher, kepala, bahu → lengan atas → lengan bawah, paha → betis → kaki, kerah/selendang/kain batik prosedural) serta interpolasi kurva kamera (*orbit*, *dolly-in*, *low-angle hero/monster shot*).
4. **Render CLI & Mux Audio/Subtitle (`ffmpeg`)**:
   - Pertama render 1 still tes (`--quit-after 3` atau screenshot) dan **inspeksi visual** untuk memastikan pencahayaan, eksposur, dan posisi kamera aman.
   - Render klip penuh memakai:
     ```bash
     Godot_v4.7.2-stable_win64_console.exe --path <project_dir> --write-movie <out.avi> --fixed-fps 30 --quit-after <frames>
     ```
   - Gabungkan video `.avi` dengan voice-over TTS + BGM/SFX + subtitle zona aman TikTok menggunakan `ffmpeg` / `imageio_ffmpeg` ke folder `output/` lalu panggil `artifact_publish`.

## Pitfalls
- **CLI & `preload`**: Saat menjalankan Godot langsung dari CLI tanpa membuka Editor, cache `class_name` belum terbuat — selalu muat modul dengan `const Foo = preload("res://foo.gd")` daripada mengandalkan `class_name`. Gunakan `CylinderMesh` (`top_radius = 0`) untuk bentuk kerucut (`ConeMesh` tidak ada di Godot 4), dan pada `SphereMesh` **wajib atur `height = radius * 2.0`** (default `height = 1.0` akan membuat bola gepeng/lonjong jika radius diubah).
- Atur `DirectionalLight3D.shadow_bias = 0.06` & `shadow_normal_bias = 1.6` untuk mencegah garis shadow acne pada kain/karakter.
- Atur `[display] window/size/viewport_width=720`, `viewport_height=1280` (atau `1080x1920`), `stretch/mode="viewport"`, dan `[movie_writer] movie_file=...` di `project.godot` bila memakai CLI `--write-movie`.
- Pastikan kamera `Camera3D` tidak terhalang cabang pohon/dinding gubuk di setiap shot, dan panggil `get_tree().quit()` dari script main begitu durasi cerita berakhir.
- Di Windows ARM / tanpa GPU NVIDIA, gunakan renderer `forward_plus` jika D3D12/Vulkan iGPU didukung, atau fallback ke `--rendering-method gl_compatibility` (`Compatibility`) bila render driver gagal diinisialisasi.
