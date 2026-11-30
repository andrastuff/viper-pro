# Deployment UI Viper Pro

Untuk instalasi dan hosting biasa, gunakan [README root](../../../README.md) dan contoh reverse proxy di `deploy/`. Jalankan core dan UI Viper Pro; UI meneruskan `/viper-api/*` ke core. Gunakan HTTPS untuk akses melalui domain dan pastikan proxy tidak menahan SSE.

## Image UI terpisah

`apps/ui/compose.yaml` membangun UI saja, bukan core. Konfigurasi root `.env` tetap menjadi sumber konfigurasi monorepo. Build memakai `STANDALONE_AUTH=true`, `NEXT_PUBLIC_VIPER_EDITION=pro`, `NEXT_PUBLIC_ENABLE_MULTI_MODEL=true`, `NEXT_PUBLIC_VIPER_DRIVER=http`, dan `NEXT_PUBLIC_EMBED_ALLOWED_ORIGINS` yang sesuai. Atur `VIPER_DOCKER_HOST_URL` ke alamat **core Viper Pro yang bisa dijangkau dari container UI**, termasuk port core yang benar. `127.0.0.1` di dalam container menunjuk container itu sendiri. Jangan mengubah binding core tanpa mempertimbangkan jaringan dan autentikasi.

Perhatian: default saat ini pada Compose/Dockerfile masih memakai alamat backend dan mode SSO lama. Nilai `VIPER_HOST_URL` native juga mempunyai default lama bila root `.env` tidak menyetelnya. Nilai tersebut harus ditimpa; nama variabel tetap dipakai oleh implementasi sekarang. `VIPER_DOCKER_NETWORK` memilih jaringan Docker eksternal yang harus sudah tersedia. Default bind UI adalah `127.0.0.1:3100`.

Jalankan `npm run ui:docker` dari root setelah menyiapkan jaringan dan konfigurasi. Build Next membekukan rewrite dan konfigurasi publik; ubah konfigurasi lalu build ulang image, bukan hanya restart. Prosedur ini tidak membuktikan bahwa deployment Docker telah diuji pada mesin ini.
