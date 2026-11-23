# Deploy UI secara terpisah

Repo ini memiliki `compose.yaml` sendiri. Build dan start UI tidak membutuhkan checkout repo host
atau engine. Backend hanya dibutuhkan ketika pengguna mengirim request chat.

1. Buat `.env` dari `.env.example` jika belum ada.
2. Sesuaikan launchpad URL, origin embed yang diizinkan dan alamat backend Docker.
3. Jalankan dari repo UI:

```sh
docker compose up --build -d
docker compose ps
docker compose logs --tail=100 viper-ui
```

| Setting `.env` UI | Fungsi |
| --- | --- |
| `VIPER_DOCKER_HOST_URL` | Tujuan rewrite dalam image, default `http://viper-host:4300` |
| `VIPER_HOST_URL` | Tujuan rewrite saat native `npm run dev`; default127.0.0.1 |
| `VIPER_DOCKER_NETWORK` | Jaringan infrastruktur eksternal; samakan dengan host untuk satu server |
| `VIPER_UI_PORT` | Published port di server, default3100 |
| `VIPER_DOCKER_BIND_HOST` | Default127.0.0.1, akses publik melalui reverse proxy |
| `LAUNCHPAD_URL`, `LAUNCHPAD_ACCOUNT_TYPE` | Tujuan login pengguna |
| `NEXT_PUBLIC_EMBED_ALLOWED_ORIGINS` | Origin aplikasi yang boleh memasang iframe |
| `NEXT_PUBLIC_VIPER_DRIVER` | `http` untuk backend asli; `mock` hanya demo |
| `NEXT_PUBLIC_VIPER_API_URL` | Browser memakai `/viper-api`, same-origin |
| `NEXT_PUBLIC_STREAM_RESPONSE` | Efek tampilan streaming, defaulttrue |

Compose membaca `.env` UI otomatis. Backend tidak membaca file ini. Tidak ada provider key,
DB password atau token SSO di sini. Dockerfile mengecualikan `.env*` dari konteks image;
Compose hanya meneruskan build arguments yang disebutkan secara eksplisit.

Next membekukan public env, launchpad config dan rewrite pada build. Setelah mengubah nilai
tersebut, jalankan kembali `docker compose up --build -d`; restart container saja tidak cukup.
UI tidak memakai runtime `env_file`, dan tidak memerlukan file `deploy/` dari repo lain.

Jaringan default `userservices_internal_network` harus sudah ada pada server. Kedua repo boleh
berada di lokasi directory berbeda; koneksi runtime menggunakan DNS Docker, bukan relative path.
Untuk backend di server berbeda, ubah `VIPER_DOCKER_HOST_URL` ke alamat backend yang dapat
dijangkau server UI. Jangan menunjuk `127.0.0.1:4300` dari container UI.

Publikasikan UI melalui reverse proxy/TLS. Nonaktifkan proxy buffering dan compression pada
`/viper-api/*` agar SSE mengalir. Pemilihan domain production (D-03) tetap keputusan rilis user;
Compose ini tidak membuat asumsi domain atau mengubah cookie SSO.

Task U5-01 baru mencakup packaging terpisah; rilis/domain production belum ditandai selesai.
Hasil pemeriksaan aktual dicatat pada progress. Startup container belum diuji di workspace ini
karena Docker daemon tidak tersedia.
