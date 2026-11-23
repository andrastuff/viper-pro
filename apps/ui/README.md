# Viper UI

> Frontend Web Application & Embeddable Widget untuk **Viper Assistant (Ask Viper)**.

Viper UI adalah antarmuka percakapan modern berbasis **Next.js 16 (Turbopack)** dan **Tailwind CSS 4**. Repositori ini menyediakan pengalaman chat interaktif seperti ChatGPT/Claude, baik sebagai aplikasi chat mandiri (*fullscreen*) maupun sebagai widget panel samping (*slide-over drawer*) yang dapat disematkan ke dalam aplikasi dashboard Duluin lainnya (seperti `workspace.duluin.com`).

---

## Tiga Mode Penggunaan

1. **Landing Page (`/`)**: Halaman selamat datang dan pengenalan kemampuan AI.
2. **Full-Page Chat (`/chat`)**: Antarmuka percakapan halaman penuh lengkap dengan sidebar riwayat obrolan responsif (desktop & mobile).
3. **Embed Panel (`/embed`)**: Panel slide-over dari sisi kanan yang disematkan melalui iframe ke dalam dashboard aplikasi Duluin lain.

---

## Arsitektur & Alur Autentikasi

Viper UI tidak memiliki sistem login internal sendiri. Autentikasi sepenuhnya terhubung ke ekosistem SSO Duluin:

```text
┌─────────────────────────────────────────────────────────────┐
│              Host App (mis. workspace.duluin.com)           │
│   <button data-viper-toggle>  +  <script src="embed/v1.js">  │
└──────────────────────────────┬──────────────────────────────┘
                               │ klik tombol → slide panel kanan
┌──────────────────────────────▼──────────────────────────────┐
│                    iframe VIPER-UI (/embed)                 │
│      Membaca cookie SSO (APP_TOKEN) pada domain bersama     │
│      Port: 3100 (atau domain publik UI)                     │
└──────────────────────────────┬──────────────────────────────┘
                               │ Proxy rewrite: /viper-api/*
┌──────────────────────────────▼──────────────────────────────┐
│                         VIPER-HOST                          │
│      Memvalidasi token ke SSO & mengelola sesi AI           │
│      Port: 4300                                             │
└──────────────────────────────┬──────────────────────────────┘
                               │ Protokol MCP
┌──────────────────────────────▼──────────────────────────────┐
│                      MCP Gateways / Services                │
│            (Workin HRIS, Invoice, Payroll, dll.)            │
└─────────────────────────────────────────────────────────────┘
```

---

## Fitur Utama UI

* **Efek Streaming Kata-per-Kata (Typewriter)**: Respons asisten AI dapat mengalir kata demi kata secara real-time via Server-Sent Events (SSE). Dapat diaktifkan/dinonaktifkan melalui variabel `NEXT_PUBLIC_STREAM_RESPONSE`.
* **Indikator Proses Berpikir Agen (*Agent Thinking*)**: Menampilkan status saat agen sedang memahami pertanyaan, menyiapkan data, maupun memanggil tools.
* **Inspektor Tool Call MCP**: Mengetuk status eksekusi tool menampilkan modal inspeksi payload data JSON telemetri.
* **Kartu Persetujuan (*Human Approval Card*)**: Aksi yang mengubah data penting (misal penambahan shift kerja atau pembuatan jadwal) menampilkan kartu persetujuan yang meminta konfirmasi pengguna sebelum dieksekusi.
* **Riwayat Percakapan Lengkap**:
  - Pengelompokan waktu (Hari Ini, Kemarin, 7 Hari Lalu).
  - Fitur **Pin (Sematkan)** percakapan penting ke section paling atas.
  - Dialog konfirmasi hapus percakapan berbasis **React Portal** di tengah layar (*centered modal*).
  - Sidebar desktop yang tetap terbuka saat navigasi riwayat.
* **Aksi Cepat Pesan**:
  - Salin pesan (*Copy to Clipboard*) dengan indikator feedback.
  - Buat ulang jawaban (*Regenerate*) pada pesan asisten.
  - Edit prompt pengguna (*Edit Prompt*) secara instan.
* **Dukungan Client Tool (`read_page`)**: Kemampuan AI untuk membaca halaman web yang sedang aktif dibuka pengguna di dashboard host jika diminta.
* **Dukungan Multi-Bahasa (i18n)**: Bahasa Indonesia dan English.

---

## Cara Memasang Widget Embed di Aplikasi Dashboard Lain

Untuk menyematkan panel Viper ke aplikasi frontend lain (misalnya dashboard Next.js, React, atau HTML statis):

1. **Tambahkan Skrip Loader**:
   Masukkan skrip loader di header atau layout aplikasi host:
   ```html
   <script src="https://viper.duluin.com/embed/v1.js" data-app="workspace"></script>
   ```
2. **Tambahkan Tombol Pemicu (*Toggle Button*)**:
   Beri atribut `data-viper-toggle` pada tombol pembuka panel di navbar/header aplikasi Anda:
   ```html
   <button data-viper-toggle>Tanya Viper</button>
   ```
3. **(Opsional) Aktifkan Fitur Baca Halaman**:
   Tambahkan atribut `data-page-read="on"` pada body atau kontainer utama agar AI diizinkan membaca teks di halaman saat diminta oleh pengguna.

---

## Deployment Menggunakan Docker Compose

Deploy UI dilakukan secara mandiri (*standalone*). Image frontend tidak membutuhkan kode backend host atau engine saat proses build.

### 1. Pastikan Network Docker Tersedia
UI bergabung ke jaringan infrastruktur bersama yang sama dengan `viper-host`:
```bash
docker network create userservices_internal_network
```

### 2. Siapkan File `.env`
Di monorepo Viper Pro, UI memakai **`.env` di root repo** (bagian `UI`), yang dimuat `next.config.ts`.
Salin dari root bila belum ada:
```bash
cp ../../.env.example ../../.env
```

Sesuaikan nilai-nilai penting berikut:
```env
# Alamat Launchpad login publik
LAUNCHPAD_URL=https://workspace.duluin.com
LAUNCHPAD_ACCOUNT_TYPE=launchpad_workspace

# Driver: gunakan 'http' untuk production (terhubung ke viper-host)
NEXT_PUBLIC_VIPER_DRIVER=http

# Hostname container backend viper-host di dalam Docker network
VIPER_DOCKER_HOST_URL=http://viper-host:4300

# Domain yang diizinkan memasang iframe /embed (CSP frame-ancestors & postMessage allowlist)
NEXT_PUBLIC_EMBED_ALLOWED_ORIGINS=https://workspace.duluin.com,https://app.duluin.com

# Efek streaming kata per kata (true/false)
NEXT_PUBLIC_STREAM_RESPONSE=true

# Port yang dipublikasikan (default 3100)
VIPER_UI_PORT=3100
```

### 3. Jalankan Kontainer
Dari root monorepo (memakai `.env` root):
```bash
npm run ui:docker   # = docker compose -f apps/ui/compose.yaml --env-file .env up --build -d
```

> [!IMPORTANT]
> **Catatan Penting Build-Time Next.js**:
> Variabel berawalan `NEXT_PUBLIC_*`, `LAUNCHPAD_URL`, dan konfigurasi rewrite backend di-compile langsung ke dalam bundel JavaScript statis pada saat build image. Jika Anda mengubah file `.env`, Anda **wajib** menyertakan flag `--build`:
> ```bash
> npm run ui:docker
> ```

---

## Development Lokal Native (Tanpa Docker)

Pastikan Node.js `>= 22.16` sudah terpasang.

```bash
# 1. Install dependencies
npm install

# 2. Build skrip loader embed terlebih dahulu
npm run build:embed

# 3. Jalankan server development
npm run dev
```

Buka browser di:
* Chat interaktif: [http://localhost:3100/chat](http://localhost:3100/chat)
* Halaman demo iframe: [http://localhost:3100/embed-demo.html](http://localhost:3100/embed-demo.html)

### Script Pengujian & Kualitas Kode

* `npm run check`: Menjalankan validasi TypeScript (`tsc --noEmit`), ESLint, dan seluruh Vitest suite.
* `npm run test`: Menjalankan unit & component tests via Vitest.
* `npm run build`: Membangun loader embed via esbuild dan mengompilasi build produksi Next.js.
