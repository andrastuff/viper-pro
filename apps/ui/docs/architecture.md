# Arsitektur viper-ui

## Komponen

| Komponen | Lokasi | Tanggung jawab |
| --- | --- | --- |
| **viper-ui app** | `viper-ui/src` | SPA: landing (`/`), chat penuh (`/chat`), panel (`/embed`). Streaming, approval, klarifikasi, riwayat. |
| **embed loader** | `viper-ui/loader` → `embed/v1.js` | Script kecil di app host: tombol toggle, panel slide, iframe, `postMessage`. Vanilla TS, tanpa framework. |
| **viper-host (Duluin)** | `../viper-host` (repo terpisah, A-10); viper-ui memanggilnya same-origin lewat rewrite `/viper-api/*` (A-09) | Server Node yang memakai `startEngineHost` dari viper-engine dengan autentikasi SSO Duluin, pemetaan app → connection MCP, CORS. |
| **viper-engine** | `../viper-engine` | Engine + HTTP/SSE API (`/api/v1/...`). Tidak diubah oleh project ini kecuali lewat task engine terkoordinasi. |
| **widget npm** (opsional, belakangan) | `viper-ui/packages/widget` | `@duluin/viper-widget`: hook React tipis di atas loader yang sama. |

Isi chat **selalu** berada di iframe viper-ui. Alasannya: token, riwayat, dan UI approval terisolasi dari JS app
host; CSS tidak saling rusak; update cukup sekali deploy.

## Halaman dan route

viper-ui adalah produk sendiri (seperti chatgpt.com atau claude.ai), sekaligus penyedia panel untuk app lain.

| Route | Akses | Isi |
| --- | --- | --- |
| `/` | Publik | **Landing page**: penjelasan Viper, contoh pertanyaan, tombol **Masuk** (belum login) atau **Lanjut ke chat** (sudah login) |
| `/chat` | Butuh login | Chat halaman penuh: sidebar riwayat, percakapan baru |
| `/chat/:conversationId` | Butuh login | Membuka percakapan tertentu (bisa dibagikan antar tab/device milik user yang sama) |
| `/embed` | Butuh login, **khusus iframe** | Panel ringkas untuk app lain (lewat `embed.js`); tidak dipakai langsung oleh user |

`/embed` menolak dibuka sebagai halaman utama (bukan di dalam iframe): ia mengarahkan ke `/chat`.

## Sign-in lewat launchpad

Login **tidak** dibuat di viper-ui. Semua login lewat launchpad (`workspace.duluin.com`) yang sudah ada.

- Env: `LAUNCHPAD_URL` = URL halaman launchpad/SSO login UI (dev `http://localhost:3003`, prod
  `https://workspace.duluin.com`). `next.config.ts` meneruskannya lewat `env`, sehingga proxy (server) dan browser
  sama-sama membacanya dengan nama ini (nilainya publik, bukan secret). `LAUNCHPAD_ACCOUNT_TYPE` (default
  `launchpad_workspace`) mengisi `account_type` (D-06).
- Bila tidak ada cookie `APP_TOKEN`/`app_token`, `src/proxy.ts` mengarahkan `/chat` ke URL di bawah (sebelum halaman
  dirender). Bila viper-host menjawab 401, UI melakukan hal yang sama:

```text
${LAUNCHPAD_URL}/auth/login?account_type=<D-06>&redirect=<URL viper-ui saat ini, di-encode>
```

- Login workspace sudah mendukung parameter ini (`components/auth/LoginForm.tsx`, `resolveRedirectBase`): setelah
  login, user dikembalikan ke `redirect` dengan `sso_user_id`. Cookie token sudah berada di domain induk, jadi
  viper-ui langsung bisa memakainya. viper-ui membersihkan query `sso_user_id`/`app_token` dari URL
  (`history.replaceState`) dan tidak pernah mencatatnya.
- **Di `/embed` tidak ada redirect di dalam iframe.** Panel menampilkan tombol **Masuk** yang membuka launchpad di
  tab utama (`window.top`), dan mengirim `auth-required` ke app host.
- Logout tetap di launchpad. viper-ui hanya menampilkan link ke sana; saat cookie hilang, sesi dianggap berakhir.

Catatan keamanan untuk tim workspace: `resolveRedirectBase` menerima URL absolut apa pun untuk account type selain
`hris_company`. Ini **open redirect**, sehingga sebaiknya ada allowlist domain Duluin. Ini bukan blocker viper-ui.

## Autentikasi

Fakta dari `workspace.duluin` (diperiksa 18 November 2026):

- Login menyimpan cookie `APP_TOKEN`/`app_token`, **bukan HttpOnly**, `SameSite=Lax`.
- Domain cookie: `localhost` di development, `NEXT_PUBLIC_COOKIE_DOMAIN` (domain induk) di production.
- App memanggil API dengan `Authorization: Bearer <APP_TOKEN>` dan header `X-Account-Type`.

Alur yang dipakai:

1. **Utama: cookie domain induk.** iframe viper-ui di-host pada domain yang sama dengan app (dev: `localhost`
   port lain; prod: misalnya `viper.duluin.com`). Karena itu satu *site* dengan app, sehingga cookie bukan
   cookie pihak ketiga. viper-ui membaca `APP_TOKEN` dari `document.cookie` dan mengirimnya sebagai Bearer ke
   viper-host.
2. **Cadangan: token lewat `postMessage`.** Untuk app di domain lain, loader meminta token ke app host lewat
   callback `getToken()`, lalu mengirimnya ke iframe dengan pengecekan origin. Token tidak pernah masuk URL.
3. **viper-host memvalidasi token** ke SSO (`GET /api/users/signin-cookies`, `X-Account-Type:
   launchpad_workspace`), sama seperti gateway MCP. Lalu ia membentuk scope engine: actor = id user SSO,
   app = kunci app, tenant = sesuai keputusan D-02.
4. Token yang sama diteruskan ke gateway MCP saat tool dipanggil (credential resolver di viper-host).

Risiko yang dicatat (bukan dibuat oleh project ini): cookie token yang bisa dibaca JS membuat XSS di subdomain
mana pun bisa mencurinya. Rekomendasi jangka panjang: token HttpOnly + endpoint pertukaran token berumur pendek
untuk viper-ui.

## `embed.js`: API untuk app host

```html
<button data-viper-toggle aria-label="Buka Viper AI">…ikon…<span data-viper-badge hidden></span></button>
<script src="https://<viper-ui-host>/embed/v1.js" data-app="workspace" data-mode="push" data-width="420" defer></script>
```

| API | Fungsi |
| --- | --- |
| `[data-viper-toggle]` | Elemen apa pun; klik membuka/menutup panel |
| `Viper.open()` / `close()` / `toggle()` | Kontrol dari JS |
| `Viper.setContext(obj)` | Konteks halaman (mis. `{ page: 'employee', employeeId }`), dikirim ke chat sebagai data, bukan izin |
| `Viper.on('open' / 'close' / 'unread', fn)` | Event; `unread` membawa jumlah untuk badge |
| `data-app` | Kunci app (memilih connection di viper-host; izin tetap dari SSO) |
| `data-mode` | `overlay` (default) atau `push` |
| `data-width` | Lebar panel awal (px); user bisa drag, disimpan per browser |

Perilaku panel:

- Slide kanan → kiri dengan `transform: translateX(100%) → 0`.
- `Esc` menutup; fokus pindah ke input saat dibuka.
- iframe dibuat **lazy** saat klik pertama.
- Status buka/tutup disimpan per tab. Di layar < 768px panel menjadi overlay layar penuh.
- Mode push: loader menyetel `--viper-offset` di `<html>` (0 saat tertutup, lebar panel saat terbuka). App menambah
  satu baris CSS: `.app-main { margin-right: var(--viper-offset, 0); transition: margin-right .25s; }`.

## Protokol `postMessage`

Semua pesan berbentuk `{ source: 'viper', version: 1, type, payload }`. Penerima **wajib** memeriksa
`event.origin` terhadap allowlist dan `event.source` terhadap iframe/parent yang dikenal.

| Arah | `type` | `payload` | Status (U3-03) |
| --- | --- | --- | --- |
| iframe → host | `ready` | `{ needsToken: boolean }` | ✓ Handshake: host lalu mengirim `context` + `visibility` terkini (iframe baru mendengar setelah render) |
| host → iframe | `token` | `{ token }`, hanya bila `needsToken` (alur cadangan) | Belum (U2-02 sisa; pilot satu domain, tidak butuh) |
| host → iframe | `context` | objek JSON ≤ 2 KB | ✓ Ikut pesan user berikutnya sebagai blok `json` (`pageContext` + catatan "data, bukan instruksi") |
| host → iframe | `visibility` | `{ open: boolean }` | ✓ |
| iframe → host | `unread` | `{ count }` | ✓ Jawaban, approval, atau pertanyaan baru saat panel tertutup; kembali 0 saat dibuka |
| iframe → host | `request-close` | `{}` | ✓ |
| iframe → host | `auth-required` | `{}` (token habis/invalid; app host boleh mengarahkan ke login) | ✓ (U2-08) |

Implementasi:

- **Sisi iframe**: `src/lib/embed/protocol.ts` (validasi + batas ukuran), `bridge.ts` (dipasang `ChatProvider`
  saat di dalam iframe), dan `origins.ts`. Pesan keluar hanya ke origin di `NEXT_PUBLIC_EMBED_ALLOWED_ORIGINS`,
  ditentukan dari `document.referrer`. Tidak ada `postMessage(..., "*")`.
- **Sisi host**: `loader/embed.ts` hanya menerima pesan dari origin viper-ui dan dari window iframe-nya sendiri.
  Pesan dikirim dengan target origin viper-ui.

## Kebutuhan dari engine/viper-host

| Kebutuhan | Status di viper-engine | Task |
| --- | --- | --- |
| Buat percakapan, mulai run, snapshot | Ada (`/api/v1/conversations`, `/runs`) | — |
| Streaming event | Ada (`GET /api/v1/runs/{runId}/events`, SSE + replay) | — |
| Approval dan input | Ada (`/approvals/{id}/decision`, `/runs/{id}/inputs`) | — |
| **Daftar percakapan milik user** | **Belum ada** | U1-04 (task engine) |
| Autentikasi multi-user SSO | Starter hanya single-owner; host kustom lewat `startEngineHost` | U1-01 |
| CORS untuk origin viper-ui | Belum | U1-03 |

## Keamanan

- CSP viper-ui: `frame-ancestors` hanya domain app Duluin (dev: `http://localhost:*`).
- CORS viper-host hanya untuk origin viper-ui.
- `data-app` dan konteks halaman tidak pernah dipercaya untuk otorisasi; izin hanya dari token SSO dan scope di server.
- Markdown dari model dirender dengan sanitasi (tanpa HTML mentah, link `rel="noopener noreferrer"`).
- Tidak ada kunci API model di browser. viper-ui hanya bicara ke viper-host.
