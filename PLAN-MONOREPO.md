# PLAN-MONOREPO: menyatukan viper-pro dan viper-ui

Status: **FASE 0–4 DIKERJAKAN 2026-11-23 (Claude)** di branch `chore/monorepo`; menunggu review pemilik untuk merge ke
`main` + tag `monorepo-v1` (Fase 4 langkah 4). Disusun oleh Viper.
Fokus dokumen ini hanya **menyatukan repo**. Docker satu perintah, launcher host, login standalone dan
pemindahan `skills/` ke root adalah fase lanjutan (lihat bagian terakhir), bukan bagian dari pekerjaan ini.

## 1. Keputusan pemilik (2026-11-23)

| Topik | Keputusan |
| --- | --- |
| Lokasi monorepo | `D:\Development\App\viper-pro` (repo git yang sudah ada) |
| Backend | Isi viper-pro sekarang dipindah ke `apps/core` |
| Frontend | `viper-ui` **disalin** (copy-paste, tanpa riwayat git) ke `apps/ui` |
| Git | Tetap repo `viper-pro`; `apps/ui` menjadi file baru di repo ini |
| `viper-ui` lama | Milik **viper-host** (agentic copilot SaaS). **Diabaikan** oleh Viper Pro mulai sekarang (K2) |
| `viper-engine` | Tidak berubah: tetap paket `.tgz` di `apps/core/vendor/` |
| Data runtime (K1) | **Tetap di root repo** (lihat bagian 2a) |
| Branch (K3) | **`main`**. Pekerjaan dari `stabilize/phase-snapshot` di-merge ke `main` dulu (Fase 0) |

Akibat: `apps/ui` adalah satu-satunya UI Viper Pro ke depan; tidak ada sinkronisasi balik ke `viper-ui`.

## 2. Struktur target (akhir pekerjaan ini)

```
viper-pro/                      ← root repo git (tetap)
├─ apps/
│  ├─ core/                     ← seluruh isi viper-pro sekarang (src, tests, scripts, skills, vendor, docs, ...)
│  └─ ui/                       ← salinan viper-ui (src, e2e, loader, public, docs, ...)
├─ packages/                    ← kosong dulu (README penjelas); diisi nanti, mis. tipe kontrak chat
├─ PLAN.md, PLAN-*.md           ← tetap di root (rencana level repo)
├─ PLAN-MONOREPO.md             ← dokumen ini
├─ README.md                    ← README root baru (ringkas, menunjuk ke apps/*)
├─ AGENTS.md                    ← aturan agen level monorepo (baru)
├─ package.json                 ← root, npm workspaces ["apps/*"] (Fase 3)
├─ .gitignore                   ← gabungan
└─ .env.example                 ← belum dipindah di fase ini (tetap per app)
```

## 2a. Apa yang tetap di root dan apa yang perlu diubah (K1)

Prinsip: **`apps/` = kode, root = data + rencana.** Core dijalankan dari `apps/core` (cwd), tetapi
`VIPER_PRO_WORKSPACE_ROOT` menunjuk ke root repo. Dengan begitu agen melihat seluruh monorepo (core + ui), dan semua
data yang ditulis lewat workspace root otomatis tetap di root.

**Di root (tidak dilacak git, kecuali disebut):**

| Path | Isi | Ditulis oleh |
| --- | --- | --- |
| `.viper/data/workspaces/<uuid>` | workspace privat per user (multiuser) | `workspace/resources.ts` (via workspace root) |
| `.viper/python/` | env Python terkelola + katalog | `python/paths.ts` (via workspace root) |
| `.viper/state/` | `work-claims.json`, `config-fingerprint.json` | `coordination/claims.ts`, `runtime/fingerprint.ts` |
| `projects/` | file project Python + `PROGRESS.md` | `python/paths.ts`, `workspace/progress-view.ts` |
| `output/` | hasil untuk diunduh (`output/docs`, charts, videos, browser) | skill, tool, route `/files` |
| `.viper-cache/` | cache (matplotlib, skrip restart) | `skills/runner.ts` |
| `.venv/` | Python untuk menjalankan skill (dari `apps/core/skills/*/requirements.lock`) | dibuat ulang (path absolut) |
| `artifacts/` | snapshot revision skill | `skills/snapshot.ts` |
| `.env` | **satu** `.env` untuk core (rahasia) | operator |
| `PLAN.md`, `PLAN-*.md` | rencana level repo (**dilacak git**) | manusia/agen |
| `.gitignore`, `README.md`, `AGENTS.md`, `package.json` | level monorepo (**dilacak git**) | Fase 3 |

**Di `apps/core` (kode):** `src/`, `tests/`, `scripts/`, `skills/` (definisi skill), `vendor/` (engine `.tgz`),
`docs/`, `package.json`, `tsconfig*.json`, `compose.yaml`, `.env.example`, `README.md`, `dist/`, `node_modules/`.

**Di `apps/ui` (kode):** seluruh isi viper-ui tanpa rahasia/cache; `.env.local` milik ui sendiri (bukan rahasia
model, hanya URL dan flag publik).

**Perubahan kode yang diperlukan (Fase 1), karena masih bergantung pada cwd, bukan workspace root:**

> **Status 2026-11-23: sudah dikerjakan lebih awal** (commit `3a4f803`, Claude) tanpa mengubah perilaku layout
> sekarang: semua path di tabel ini kini lewat `src/config/app-root.ts` (`VIPER_PRO_WORKSPACE_ROOT`, fallback cwd).
> Yang tersisa untuk Fase 1 hanya baris `package.json` (`--env-file-if-exists=../../.env`) dan `.env`
> (`VIPER_PRO_WORKSPACE_ROOT`), karena keduanya baru benar setelah file dipindah.

| File | Sekarang | Ubah menjadi |
| --- | --- | --- |
| `src/skills/runner.ts:53`, `src/python/runtime.ts:43` | `path.resolve(".venv")` | `path.join(workspaceRoot, ".venv")` (fallback cwd bila tidak ada) |
| `src/skills/snapshot.ts:9` | `path.resolve("artifacts")` | `path.join(workspaceRoot, "artifacts")` |
| `src/tools/os/registry/browser-session.ts:142` | `path.resolve("output/browser")` | `path.join(workspaceRoot, "output", "browser")` |
| `src/models/dynamic.ts:142` | `.env` di cwd | lokasi `.env` yang sama dengan yang dimuat saat start (lihat di bawah) |
| `package.json` skrip `dev`/`db:migrate` | `--env-file-if-exists=.env` (cwd) | `--env-file-if-exists=../../.env` |
| `.env` | `VIPER_PRO_WORKSPACE_ROOT` default `.` | `VIPER_PRO_WORKSPACE_ROOT=../..` (atau path absolut root) |
| `scripts/pack-engine.mjs:8` | default `../viper-engine` (relatif cwd) | `../../../viper-engine` atau env `VIPER_ENGINE_DIR` (review M3) |
| `scripts/claims.mjs` | `VIPER_PRO_WORKSPACE_ROOT` default `.` | default ke root git (`git rev-parse --show-toplevel`), agar klaim tidak terbelah (review M4) |
| `scripts/eval/run.mjs` | `path.resolve("artifacts", "evals")` | `<workspaceRoot>/artifacts/evals`, konsisten dengan tabel data di atas |

Tetap relatif ke `apps/core` (benar apa adanya): `VIPER_SKILLS_DIR` default `skills`, `engineBuild()` (membaca
`vendor/engine.json`), `vendor/`. Setiap perubahan di atas mendapat test kecil (path dihitung dari workspace root).

## 3. Hal yang ditemukan saat survei (2026-11-23)

- viper-pro: aktif di branch `stabilize/phase-snapshot`; branch `main` ada di `918a646` dan merupakan leluhur
  langsung (cek ulang 2026-11-23: 24 commit di depan `main`, 0 di belakang → merge Fase 0 = fast-forward, tanpa
  konflik). Update engine `.tgz` (`c8ead46f…`) sudah di-commit (`355bc1d`); yang belum: `skills/office-docs/`,
  `PLAN-MONOREPO.md`.
- viper-ui: branch `stabilize/steering-timeline`, 45 commit, bersih. 214 file / 2,4 MB tanpa `node_modules`,
  `.next`, `.git`. Gemini aktif mengerjakan task UX-* di sana.
- Data runtime di root viper-pro (diabaikan git, **tidak ikut `git mv`**): `.venv`, `.viper/` (data workspace +
  env Python terkelola), `.viper-cache/`, `output/`, `projects/`, `artifacts/`, `dist/`, `node_modules/`, `.env`.
- Kode yang bergantung pada direktori kerja (cwd): `VIPER_PRO_WORKSPACE_ROOT` default `.`, `VIPER_SKILLS_DIR`
  default `skills`, skill runner memakai `path.resolve(".venv")`, data default `<workspaceRoot>/.viper/data`,
  checkpoint/worktree/evolution memakai workspace root sebagai repo git.
- `.venv` dan env Python di `.viper/python` menyimpan path absolut: **tidak bisa dipindah**, harus dibuat ulang.

## 4. Fase dan langkah

### Fase 0 — Persiapan dan pembekuan (wajib sebelum memindah apa pun)

1. Umumkan pembekuan ke semua agen (Claude, Gemini, GPT): klaim area `monorepo` **dan** `pro-restart` lewat
   `work_claim` / `scripts/claims.mjs`; tidak ada edit di viper-pro dan viper-ui, dan tidak ada restart Pro, selama
   Fase 1–2 (review M6). Task UX-* yang sedang berjalan di viper-ui di-commit dulu sebelum pembekuan (review M7).
2. viper-pro: putuskan dan commit perubahan yang tertunda (update engine `.tgz`, `skills/office-docs/`). Working tree
   harus bersih (`git status` kosong).
3. Gabungkan ke `main`: merge `stabilize/phase-snapshot` ke `main` (setelah `npm run check` hijau), lalu
   `git switch main`. Seluruh pekerjaan monorepo berbasis `main`.
4. viper-ui: catat commit sumber terakhir (`git -C ..\viper-ui rev-parse HEAD`) untuk dicantumkan di commit salinan.
   Setelah salinan dibuat, viper-ui tidak lagi disentuh untuk pekerjaan Viper Pro.
5. Checkpoint pengaman: `git tag pre-monorepo` di `main` (dan `os_git_checkpoint`).
   **Git tidak melindungi file yang diabaikan** (K4: test, config test dan docs tetap tidak dilacak). Rollback git
   tidak mengembalikannya. Karena itu buat backup dan manifest di **luar** kedua repo:
   ```powershell
   $bk = "D:\Development\Backup\monorepo-$(Get-Date -Format yyyyMMdd-HHmm)"; New-Item -ItemType Directory $bk | Out-Null
   # semua file yang diabaikan git kecuali artefak/cache/rahasia: itulah yang tidak bisa dipulihkan dari git
   foreach ($repo in 'viper-pro','viper-ui') {
     $files = git -C "..\$repo" ls-files --others --ignored --exclude-standard |
       Where-Object { $_ -notmatch '^(node_modules|\.next|dist|\.venv|\.viper|\.viper-cache|output|projects|artifacts|test-results|playwright-report)/' -and $_ -notmatch '(^|/)\.env' }
     $files | Set-Content "$bk\$repo-manifest.txt"
     Compress-Archive -Path ($files | ForEach-Object { "..\$repo\$_" }) -DestinationPath "$bk\$repo-ignored.zip"
     "$repo: $($files.Count) file" }
   ```
   Catat jumlah file per repo dan path `$bk` di commit Fase 1/2. Manifest ini dipakai untuk verifikasi setelah
   pindah. Di sesi PowerShell baru, set ulang `$bk` ke folder backup yang sama sebelum menjalankan cek Fase 1–2.
6. Hentikan server dev yang berjalan dari folder viper-pro (port 4400/4401) agar tidak ada file terkunci di Windows.
   Server viper-ui lama (3100) juga dihentikan; mulai Fase 2 UI dijalankan dari `apps/ui`.

Selesai bila: `main` berisi semua pekerjaan, working tree bersih, tag `pre-monorepo` ada, backup + manifest file
yang diabaikan ada di luar repo (zip bisa dibuka), server berhenti, klaim `monorepo` dan `pro-restart` aktif.

### Fase 1 — Pindahkan viper-pro ke `apps/core` (dengan riwayat)

1. Buat branch kerja dari `main`: `git switch -c chore/monorepo` (di-merge kembali ke `main` di Fase 4).
2. Pindahkan **semua file yang dilacak git** ke `apps/core` dengan `git mv` (riwayat tetap terbaca dengan
   `git log --follow`), kecuali file level repo yang tetap di root: `PLAN.md`, `PLAN-*.md`, `.gitignore`.
   ```powershell
   New-Item -ItemType Directory apps\core | Out-Null
   $keep = 'PLAN.md','PLAN-PHASE11-BROWSER-AGENT.md','PLAN-MONOREPO.md','.gitignore','apps'
   git ls-files | ForEach-Object { ($_ -split '/')[0] } | Sort-Object -Unique |
     Where-Object { $_ -notin $keep } | ForEach-Object { git mv $_ "apps/core/$_" }
   ```
   `README.md` ikut ke `apps/core/README.md`; README root dibuat baru di Fase 3.
3. Data runtime yang diabaikan git **tidak dipindah**: `.viper/`, `projects/`, `output/`, `.viper-cache/`,
   `artifacts/`, `.env` tetap di root (bagian 2a). Yang dibuang dan dibuat ulang: `node_modules/` dan `dist/` di root
   (dibuat ulang di `apps/core`). `.venv` **tidak perlu dibuat ulang**: lokasinya tetap di root (path absolut
   di dalamnya tetap benar) asal `runner.ts`/`runtime.ts` sudah memakai `<workspaceRoot>/.venv` (review M5).
   **Folder kode yang diabaikan git tidak ikut `git mv`** dan harus dipindah manual (review M1): `tests/`, `docs/`,
   `scripts/test-*.mjs` dan file lain di manifest Fase 0 yang bukan data runtime. Pindahkan dengan `Move-Item`
   (bukan salin lalu hapus), lalu cocokkan dengan manifest:
   ```powershell
   Move-Item tests, docs apps\core\ ; Get-ChildItem scripts\test-*.mjs | Move-Item -Destination apps\core\scripts\
   # setiap baris manifest harus ada di apps\core\<path> atau, untuk data runtime, tetap di root
   Get-Content $bk\viper-pro-manifest.txt | Where-Object { -not (Test-Path "apps\core\$_") -and -not (Test-Path $_) }
   ```
   Hasil perintah terakhir harus **kosong**. Bila ada yang hilang, pulihkan dari `$bk\viper-pro-ignored.zip`.
4. Terapkan perubahan kode di tabel bagian 2a (cwd → workspace root) beserta test-nya, lalu set di `.env` root:
   `VIPER_PRO_WORKSPACE_ROOT=../..`. Agen tetap melihat seluruh monorepo, dan checkpoint/worktree/evolution tetap
   memakai root git. Periksa juga `apps/core/compose.yaml`: path volume/`env_file` relatif masih benar.
5. Jalankan dari `apps/core`: `npm ci`, `npm run check`, test (`node --import tsx --test tests/*.test.mjs`),
   `npm run build`.
6. Commit: `chore(monorepo): move viper-pro into apps/core`.

Selesai bila: cek manifest kosong, tidak ada kode tersisa di root (`git status --ignored` di root hanya menampilkan
data runtime dari tabel 2a), `npm run check` + test hijau dari `apps/core` dengan jumlah file test sama seperti
sebelum pindah, server start dari `apps/core` dan `/health/ready` = 200, skill `office-docs` dan unduhan `/files`
berjalan (uji ulang `uji-unduhan.docx`).

### Fase 2 — Salin viper-ui ke `apps/ui` (tanpa riwayat)

1. Salin tanpa artefak lokal dan rahasia:
   ```powershell
   robocopy ..\viper-ui apps\ui /E /XD node_modules .next .git test-results playwright-report `
     /XF .env .env.local tsconfig.tsbuildinfo next-env.d.ts artifacts-*.log
   ```
   Yang **tidak** disalin: `.env`, `.env.local` (rahasia), log `artifacts-*.log`, cache build. `.env.example`,
   `.gitignore`, `.dockerignore`, `Dockerfile`, `compose.yaml`, `AGENTS.md`, `docs/` ikut tersalin.
   **File test ui diabaikan git (K4) tetapi wajib ikut tersalin**: `src/**/*.test.*`, `e2e/`, `vitest.config.*`,
   `docs/`. Robocopy menyalin semua yang tidak dikecualikan, jadi jangan tambahkan pola test ke `/XD` atau `/XF`.
   Verifikasi dengan manifest Fase 0 (hasil harus kosong):
   ```powershell
   Get-Content $bk\viper-ui-manifest.txt | Where-Object { -not (Test-Path "apps\ui\$_") }
   ```
2. Buat `apps/ui/.env.local` baru dari `.env.example` (jangan menyalin rahasia dari project lain), dengan
   `VIPER_HOST_URL=http://127.0.0.1:4400` (core).
3. Sesuaikan aturan yang menyebut path lama:
   - `apps/ui/AGENTS.md`: jalankan perintah dari `D:\Development\App\viper-pro\apps\ui` (huruf drive besar, aturan
     Vitest di Windows tetap berlaku); hapus larangan "jangan edit repo lain" yang kini tidak relevan antara core dan ui.
   - `apps/ui/docs/progress.md`: entri baru "dipindah ke monorepo viper-pro dari viper-ui@<commit>; viper-ui tidak
     lagi dipakai untuk Viper Pro".
   - Rujukan ke viper-host/SSO launchpad di docs ui tetap apa adanya dulu (login standalone = fase berikutnya).
4. Dari `apps/ui`: `npm ci`, `npm run check` (typecheck + lint + test), `npm run build`.
5. Commit: `feat(monorepo): add apps/ui copied from viper-ui@<commit>` (cantumkan commit sumber).

Selesai bila: `npm run check` hijau dari `apps/ui` (baseline saat survei: 36 file / 200 test), UI dev di 3100 dari
`apps/ui` bisa login dan chat ke core, lampiran unduhan tampil.

### Fase 3 — Root monorepo

1. `package.json` root (private) dengan `"workspaces": ["apps/*", "packages/*"]` dan skrip pembungkus:
   `dev:core`, `dev:ui`, `check` (menjalankan `check` tiap app), `build`.
2. Satu lockfile di root: hapus `apps/*/package-lock.json`, jalankan `npm install` di root, pastikan `viper-engine`
   (`file:vendor/...` relatif ke `apps/core`) tetap terpasang. **Bila npm workspaces bermasalah** (mis. Next/Vitest
   memuat modul ganda di Windows), tunda langkah ini: biarkan dua lockfile per app dan skrip root memanggil
   `npm --prefix apps/<app>`. Monorepo tetap sah tanpa workspaces.
3. `.gitignore` root: gabungkan pola core dan ui (`node_modules/`, `.next/`, `dist/`, `.env`, `.env.local`,
   `.viper*/`, `output/`, `projects/`, `artifacts/`, `*.tsbuildinfo`, log Playwright). Sesuai K4, pola test dan docs
   **tetap diabaikan** (`tests/`, `test/`, `docs/`, `*.test.*`, `*.spec.*`, `vitest.config.*`, `scripts/test-*.mjs`).
   Hapus `/PLAN.md` dari ignore agar semua `PLAN*.md` dilacak (review M8). `.gitignore` di `apps/core` dan `apps/ui`
   tetap ada. Setelah diubah, `git status` tidak boleh menampilkan file test/docs sebagai file baru (tanda pola
   ignore hilang).
4. `README.md` root: apa itu Viper, struktur `apps/*`, cara menjalankan core dan ui (dev), tautan ke README per app.
5. `AGENTS.md` root: urutan baca, aturan klaim `work_claim`, satu task per commit, perintah per app, batas kualitas
   yang berlaku (lint ui tetap: file ≤ 300 baris, fungsi ≤ 60 baris, kompleksitas ≤ 10).
6. `packages/README.md`: tujuan folder (kode bersama nanti, mis. tipe kontrak chat), belum ada paket.
7. Commit: `chore(monorepo): root workspace, readme, agents`.

### Fase 4 — Verifikasi akhir dan peralihan

1. Verifikasi dua lapis, karena test tidak dilacak git (K4):
   - **Clone bersih** ke folder sementara membuktikan semua *kode yang dilacak* lengkap: ikuti README root lalu
     install, typecheck, lint dan build kedua app. Jangan menjalankan test di clone: clone memang tidak punya test.
     Bila `npm run check` app menyertakan test, pakai skrip tanpa test (`typecheck` + `lint`).
   - **Working copy** (`D:\Development\App\viper-pro`) membuktikan test lengkap dan hijau: `check` penuh kedua app,
     dengan jumlah file test sama seperti manifest Fase 0 (ui baseline 36 file / 200 test).
2. Uji end-to-end lokal: core (4400) + ui (3100) dari monorepo, login, chat, approval, unduh `uji-unduhan.docx`.
3. Perbarui path di dokumen: `PLAN.md` (rujukan `src/...` → `apps/core/src/...` bila perlu), `docs/ui-artifact-downloads.md`.
4. Merge `chore/monorepo` ke `main` setelah review pemilik. Tag `monorepo-v1`.
5. Umumkan ke agen: semua pekerjaan **Viper Pro** sekarang di `viper-pro/apps/*` pada `main`; repo `viper-ui`
   bukan lagi bagian dari Viper Pro. Perintah baru menjalankan core: `npm run dev:core` dari root (atau
   `npm run dev` dari `apps/core`); perintah lama `cd viper-pro; node src/main.ts` tidak berlaku lagi (review M6).
   Lepas klaim `monorepo` dan `pro-restart`.
6. Simpan backup Fase 0 minimal sampai `monorepo-v1` dipakai beberapa hari tanpa masalah.

## 5. Keputusan (semua diputuskan pemilik, 2026-11-23)

- **K1. Data runtime tetap di root repo** via `VIPER_PRO_WORKSPACE_ROOT=../..` + perubahan kode di bagian 2a.
- **K2. viper-ui diabaikan** untuk Viper Pro; fokus penuh di `apps/ui`. Tidak ada sinkronisasi.
- **K3. Branch utama `main`.** Branch `stabilize/*` boleh dihapus setelah di-merge ke `main` dan tag `monorepo-v1` ada.
- **[Dicabut 2026-11-23: test, config test dan docs sekarang dilacak agar developer lain bisa berkontribusi; catatan kerja agent (handoffs, progress, audit bertanggal) tetap di luar git. Lihat CONTRIBUTING.md.]**
  **K4. Test, config test dan docs tetap tidak dilacak git** (core dan ui, sama seperti sekarang). Akibatnya git tidak
  melindunginya. Pengamannya: backup + manifest di luar repo (Fase 0), pindah dengan verifikasi manifest (Fase 1–2),
  verifikasi dua lapis (Fase 4), dan rollback memulihkan dari backup (bagian 6).

## 6. Risiko dan mitigasi

| ID | Risiko | Mitigasi |
| --- | --- | --- |
| R1 | Agen lain tetap mengedit viper-ui untuk Viper Pro | Umumkan K2 di Fase 0 dan Fase 4; `apps/ui/AGENTS.md` menyebut repo ini satu-satunya UI |
| R2 | Path relatif ke cwd rusak setelah pindah (skills, `.venv`, data) | Perubahan kode bagian 2a + test, `VIPER_PRO_WORKSPACE_ROOT=../..`, uji skill + unduhan di Fase 1 |
| R8 | `stabilize/phase-snapshot` dan `main` menyimpang jauh → merge konflik | Merge di Fase 0 sebelum memindah file; selesaikan konflik saat struktur masih lama |
| R3 | Agen lain mengedit saat pemindahan → konflik | Pembekuan + `work_claim` di Fase 0 |
| R4 | Rahasia ikut ter-commit saat menyalin ui | Exclude `.env*` di robocopy; cek `git status` sebelum commit |
| R5 | npm workspaces bermasalah di Windows (modul ganda) | Fallback dua lockfile + `npm --prefix` (Fase 3 langkah 2) |
| R6 | Server dev mengunci file saat `git mv` | Hentikan server viper-pro di Fase 0 |
| R7 | Run/percakapan lama merujuk path lama | Data DB tidak berubah; hanya file workspace — dijaga dengan K1 |
| R9 | File test/docs yang diabaikan git (K4) hilang saat pindah, salin atau rollback; git tidak bisa memulihkannya | Backup + manifest di luar repo (Fase 0), `Move-Item` + cek manifest (Fase 1), robocopy tanpa pengecualian test + cek manifest (Fase 2), hitung file test (Fase 4) |
| R10 | Pola test terhapus dari `.gitignore` root sehingga test tak sengaja ikut ter-commit (melanggar K4) | Fase 3 langkah 3: pola test tetap ada; `git status` sebelum commit tidak boleh menampilkan file test |

Rollback: `git switch <branch lama>` atau `git reset --hard pre-monorepo` pada branch kerja; repo `viper-ui` tidak
diubah sama sekali oleh rencana ini. **Rollback git hanya mengembalikan file yang dilacak.** File yang diabaikan
(test, docs, `scripts/test-*.mjs`) yang sudah dipindah ke `apps/core` harus dikembalikan manual: pindahkan kembali
dari `apps/core`, atau ekstrak `$bk\viper-pro-ignored.zip` ke root, lalu cocokkan dengan manifest. Data runtime
tidak terpengaruh karena tidak pernah dipindah (K1).

## 7. Di luar cakupan (fase berikutnya, setelah monorepo stabil)

1. Docker satu perintah: Dockerfile `apps/core` (Node + Python + Chromium), `compose.yaml` root (postgres + core + ui),
   `.env.example` root, password admin pertama di log.
2. `compose.host.yml` opsional (akses `docker.sock`/folder host, dengan peringatan setara root).
3. ~~Launcher host~~ **SELESAI 2026-11-23 (dev)**: `launch-windows.cmd`/`.ps1`, `launch.sh`, `npm run setup` (idempoten:
   deps, `.env` + secret, cek/buat database PostgreSQL, migrasi, `.venv`) dan `npm run dev` (core + UI dalam satu
   terminal, pakai ulang server yang sudah jalan, buka browser, Ctrl+C mematikan seluruh pohon proses). Sisa: mode
   service (pm2/NSSM/systemd) dan `-Update` untuk instalasi produksi.
4. Login standalone sebagai default instalasi publik (`STANDALONE_AUTH=true`); SSO launchpad tetap opsi.
5. `skills/` ke root + `VIPER_SKILLS_DIR`; kode bersama ke `packages/`.
6. Backend eksekusi SSH untuk mengelola server lain (pengganti rancangan viper-node).

## 8. Review (Claude, 2026-11-23)

Kesimpulan: **rencana masuk akal dan bisa dijalankan.** Pembagian `apps/` = kode, root = data adalah keputusan yang
tepat: data runtime, venv Python dan klaim tidak perlu dipindah, dan agen tetap melihat seluruh monorepo. Fase 0
lebih ringan dari perkiraan karena merge ke `main` adalah fast-forward. Ada beberapa temuan yang harus ditangani
agar tidak ada yang hilang diam-diam. Yang sudah bisa diperbaiki langsung sudah dimasukkan ke bagian 2a dan Fase 1.

| ID | Temuan | Dampak | Tindakan |
| --- | --- | --- | --- |
| M1 | `.gitignore` core mengabaikan `tests/`, `docs/`, `scripts/test-*.mjs`, `*.test.*`. `git mv` hanya memindah file yang dilacak | test dan docs core tertinggal di root sebagai sampah tanpa pemilik | pindah manual di Fase 1 (sudah ditambahkan), lalu cek `git status --ignored` di root: tidak boleh ada kode tersisa |
| M2 | ui juga mengabaikan `docs/`, `*.test.*`, `tests/` **dan `vitest.config.*`**; core dan ui: 0 file test dilacak | Fase 4 langkah 1 (clone bersih → `check` hijau) **pasti gagal**: clone tidak punya test maupun config vitest | **diputuskan (K4): tetap tidak dilacak.** Diamankan lewat backup + manifest (Fase 0), verifikasi manifest (Fase 1–2), dan verifikasi dua lapis di Fase 4: clone = kode terlacak, working copy = test |
| M3 | `pack-engine.mjs` mencari engine di `../viper-engine` relatif cwd | setelah pindah, repack engine gagal (`apps/viper-engine` tidak ada) | sudah masuk tabel 2a |
| M4 | `scripts/claims.mjs` memakai `VIPER_PRO_WORKSPACE_ROOT` (default `.`) | dijalankan dari `apps/core` tanpa `.env` → klaim ditulis ke `apps/core/.viper/state`, sementara Viper membaca `<root>/.viper/state` → dua papan klaim, koordinasi bocor | sudah masuk tabel 2a |
| M5 | Fase 1 meminta `.venv` dibuat ulang | pekerjaan tidak perlu: `.venv` tetap di root, path absolutnya tetap valid | sudah dikoreksi di Fase 1 langkah 3 |
| M6 | Gemini (Antigravity) me-restart Pro dengan `cd D:\Development\App\viper-pro; node ... src/main.ts` (terlihat 2026-11-23) | setelah pindah perintah itu gagal, atau berjalan di tengah `git mv` dan mengunci file (R6) | Fase 0: semua agen mengklaim `monorepo` **dan** `pro-restart`; Fase 4: umumkan perintah baru (`npm run dev:core` dari root) |
| M7 | Gemini aktif di task UX-* di `viper-ui` | perubahan setelah salinan dibuat hilang (tidak ada sinkronisasi, K2) | Fase 0: tunggu task UX-* yang berjalan di-commit, catat commit sumber, baru salin; mulai saat itu UX-* dikerjakan di `apps/ui` |
| M8 | `/PLAN.md` ada di `.gitignore` tetapi file-nya dilacak (dulu di-add paksa) | membingungkan; file `PLAN-*.md` baru seperti dokumen ini mudah lupa di-commit | `.gitignore` root: hapus `/PLAN.md`, lacak semua `PLAN*.md` |
| M9 | skrip `start` (produksi) tidak memuat `.env` sama sekali | setelah pindah, produksi dari `apps/core` berjalan tanpa config | tambahkan `--env-file-if-exists=../../.env` atau dokumentasikan bahwa env diberikan oleh service manager/compose |
| M10 | `VIPER_PRO_WORKSPACE_ROOT=../..` relatif terhadap cwd | Pro yang dijalankan dari folder lain (service, skrip) menunjuk ke workspace yang salah tanpa error | gunakan path absolut di `.env`, atau core memvalidasi saat start bahwa workspace root berisi `apps/core` |

Catatan kecil:
- **Tiga tempat masih memakai cwd dan aman bila core dijalankan dari `apps/core`:** fallback `process.cwd()` di
  `adaptive-runner`, `registry/index.ts` dan `screenshot.ts`, karena workspace root selalu diberikan saat Pro
  berjalan. Tetap layak diganti ke workspace root agar tidak ada fallback diam-diam.
- **Tag pengaman:** buat `pre-monorepo` *sebelum* fast-forward. Rollback ke `main` lama juga bisa lewat `918a646`.
- **Urutan Fase 3:** coba npm workspaces di branch terpisah dulu. Next 16 + Vitest + Playwright dengan hoisting
  root kadang bermasalah di Windows, dan fallback `npm --prefix` sudah cukup untuk monorepo.
