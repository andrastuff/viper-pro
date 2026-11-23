# PLAN-SQLITE: SQLite sebagai database default, PostgreSQL opsional

Status: PROPOSED (Claude, 2026-11-23). Menunggu keputusan pemilik (bagian 8).
Tujuan produk: **instal tanpa menyiapkan database.** Launcher → browser terbuka → onboarding pengguna baru → halaman
chat, tanpa PostgreSQL, Docker, atau mengedit `.env`. PostgreSQL tetap tersedia untuk server tim, multiuser dan
instalasi Docker.

## 1. Kenapa

- Hari ini instalasi wajib PostgreSQL (atau Docker). Di mesin pengembang ini Docker bahkan tidak ada; PostgreSQL
  berasal dari Laragon. Bagi pengguna baru, itu langkah tersulit dan paling sering gagal.
- Viper Pro adalah **satu proses** (singleton lock, `apps/core/src/runtime/single-instance.ts`). Fitur PostgreSQL
  untuk banyak worker (`SKIP LOCKED`, advisory lock lintas proses) tidak dibutuhkan untuk satu pengguna di satu mesin.
- Dengan SQLite, `.env` bisa dibuat penuh otomatis (hanya `VIPER_CURSOR_SECRET`). API key dan model pindah ke
  wizard onboarding (`PLAN-AUTH-ONBOARDING.md`, P2).

## 2. Fakta hasil survei (2026-11-23)

**Engine (`viper-engine/src/adapters/persistence/postgres`)**: 41 file adapter, 18 migrasi (856 baris SQL), di belakang
port yang sudah rapi (`contracts/state/*`, `contracts/recall/ports.ts`, `contracts/learning/ports.ts`,
`contracts/api/control.ts`). Akses DB lewat `sql-client.ts` (`SqlPool`, `SqlQueryable`, `withTransaction`).

| Fitur PostgreSQL | Pemakaian | Padanan SQLite |
| --- | --- | --- |
| `FOR UPDATE` / `FOR SHARE` | 12 file, 18× (lock baris run/lease) | transaksi `BEGIN IMMEDIATE` (satu penulis) + mutex transaksi di proses |
| `SKIP LOCKED` | 3 file (klaim kerja worker) | tidak perlu: satu proses, satu worker; query tanpa klausa itu |
| advisory lock | 3 file engine + singleton Pro | mutex di proses; singleton = lock file eksklusif |
| `jsonb` + `->`, `->>`, `jsonb_typeof/array_length/array_elements` | 10 file, 39× | kolom TEXT + `CHECK (json_valid(...))`; `->>`, `json_type`, `json_array_length`, `json_each` |
| `timestamptz`, `now()`, `interval` | 10–11 file, ~80× | INTEGER epoch ms; waktu dari kode (`clock.now()`), bukan dari DB |
| `RETURNING`, `ON CONFLICT` | 8 + 4 file | didukung langsung (SQLite ≥ 3.35) |
| identity / serial | 4 file | `INTEGER PRIMARY KEY AUTOINCREMENT` |
| `CHECK (x ~ 'regex')` | 6 constraint | fungsi `regexp` buatan (didaftarkan saat koneksi dibuka) |
| `SERIALIZABLE` / `REPEATABLE READ` | 2 file | default SQLite sudah serializable |
| **21 fungsi PL/pgSQL + 40 trigger** | penjaga invariant: urutan revisi, larangan update, fence lease, guard approval/event/note/proposal, audit, `settle_steering_once` | trigger SQLite `BEFORE ... WHEN ... RAISE(ABORT)`; logika fungsi diinline ke kondisi trigger atau dipindah ke adapter. **Porsi kerja terbesar.** |
| LISTEN/NOTIFY, full-text, trigram, pgvector | **tidak dipakai** | - (SSE memakai cursor `sequence > n`, recall memakai query biasa) |

**Pro (`apps/core`)**: 7 tabel schema `viper_pro` (`workspaces`, `workspace_members`, `progress`, `progress_changes`,
`evolution`, `evolution_changes`, `schema_version`), `jsonb` 5×, satu advisory lock (singleton). Kecil.

**Uji kemampuan di mesin ini** (Node 22.16, `node:sqlite`, SQLite 3.49.1, Windows ARM64): `RETURNING`, operator
JSON, fungsi `regexp` buatan, trigger `RAISE(ABORT)` dan `ATTACH ... AS viper_engine` (nama `viper_engine.runs`
tetap berlaku) semuanya **berhasil** tanpa paket tambahan. Catatan: `node:sqlite` masih berlabel experimental di
Node 22 (mencetak ExperimentalWarning).

## 3. Keputusan desain (usulan)

1. **Driver `node:sqlite` bawaan Node**, bukan `better-sqlite3`. Alasan: tanpa kompilasi native (Windows ARM64 sering
   tanpa prebuild), tanpa dependency. Dibungkus di belakang `SqlPool` agar bisa diganti bila API experimental berubah.
2. **Dua file, nama schema tetap**: `<root>/.viper/db/engine.db` dan `pro.db`, dibuka sebagai
   `ATTACH ... AS viper_engine` dan `AS viper_pro` (diuji: berjalan, transaksi yang menyentuh keduanya berhasil).
   Semua nama tabel di SQL yang ada (`viper_engine.runs`, `viper_pro.workspaces`) **tetap sama**: tidak ada
   penerjemahan nama. Konsekuensi: dalam mode WAL, commit yang menyentuh dua file tidak dijamin atomik lintas file.
   Engine dan Pro memakai koneksi yang sama di runtime Pro. Transaksi penulisan dibatasi pada satu schema.
   (Satu file yang di-ATTACH dua kali juga diterima SQLite, tapi tidak dipakai:
   dua pager untuk satu file dalam satu koneksi berisiko untuk penguncian.)
3. **Mutex transaksi.** `node:sqlite` adalah satu koneksi sinkron; transaksi async engine (`withTransaction` dengan
   `await` di dalamnya) tidak boleh saling menyela. Adapter memakai antrean: satu transaksi aktif, `BEGIN IMMEDIATE`
   … `COMMIT`, sisanya menunggu. Pembacaan di luar transaksi juga menunggu jika memakai koneksi yang sama, agar
   tidak melihat perubahan yang belum di-commit. Mode WAL + `busy_timeout`.
4. **Waktu dari kode.** Semua `now()`/`interval` diganti nilai dari `clock.now()` yang dikirim sebagai parameter. Ini
   juga membuat test deterministik di kedua driver.
5. **Dua set adapter, satu kontrak.** Adapter SQLite ditulis terpisah (`adapters/persistence/sqlite/*`), mengikuti port
   yang sama. Query yang identik di kedua dialek boleh dibagi lewat modul bersama. Tidak memakai query builder
   (refactor 41 file tanpa manfaat langsung) dan tidak menerjemahkan SQL otomatis (rapuh).
6. **Paritas dijaga test.** Suite integrasi engine (209 test) dan test Pro yang menyentuh DB dijalankan **dua kali**,
   sekali per driver. Tidak ada fitur yang lolos bila hanya hijau di satu driver.
7. **Migrasi SQLite sendiri**: `0001` = skema hasil akhir 18 migrasi PostgreSQL saat ini (termasuk trigger), lalu
   berjalan paralel. Versi skema dicek sama seperti `ENGINE_SCHEMA_VERSION`.
8. **Konfigurasi**: `VIPER_DB_DRIVER=sqlite|postgres`. Default `sqlite`, **kecuali** `VIPER_DB_HOST` sudah diisi
   (instalasi lama tetap PostgreSQL tanpa perubahan). `VIPER_DB_DIR` opsional (default `<root>/.viper/db`).
9. **Kapan PostgreSQL**: deployment yang memerlukan database lintas-host, instalasi Docker yang memakai Compose
   database, atau pilihan eksplisit. SQLite melayani beberapa akun dari satu core dengan disk lokal. Driver
   aktif ditampilkan di `viper_status` dan ringkasan onboarding.

## 4. Fase

| Fase | Isi | Selesai bila |
| --- | --- | --- |
| **S0 Spike** (1–2 hari) | `SqlPool` SQLite + mutex transaksi; port 1 store penuh (`run-store` + `run-journal` + trigger-nya); jalankan test integrasi store itu di kedua driver; pastikan tidak ada transaksi yang menulis ke `viper_engine` dan `viper_pro` sekaligus (bagian 3.2) | test store itu hijau di dua driver; hasil cek lintas-schema dicatat di dokumen ini |
| **S1 Engine** (5–8 hari) | skema + 40 trigger SQLite, semua adapter (`run`, `journal`, `lease`, `approval`, `tool-call`, `attempts`, `events`, `steering`, `checkpoint`, `idempotency`, `api-control`, `recall`, `user-memory`, `learning`, `mcp-connection`, `worker-*`), `VIPER_DB_DRIVER` di bootstrap, `npm run check` + suite integrasi per driver | 209 test integrasi hijau di SQLite **dan** PostgreSQL; daftar trigger PostgreSQL → padanan SQLite lengkap dengan test per guard |
| **S2 Pro** (1–2 hari) | Skema Pro termasuk akun, sesi, API key terenkripsi dan progres onboarding; store workspace/progress/evolution; singleton; provisioning MCP; driver di `viper_status` | test Pro hijau di dua driver; owner dapat melanjutkan onboarding setelah restart tanpa PostgreSQL |
| **S3 Default + launcher** (1 hari) | SQLite sebagai jalur bawaan di tahap Database (Opsional); buat file setelah pengguna memilih penyimpanan lokal. Pertahankan PostgreSQL yang sudah dikonfigurasi; eval suite (PLAN 12.11) di SQLite | instal bersih tanpa PostgreSQL: pilih penyimpanan lokal → buat owner → chat; jalur PostgreSQL tetap berfungsi |
| S4 Portabilitas (opsional) | `npm run db:export` / `db:import` PostgreSQL ↔ SQLite (percakapan, memori, progress) | data pindah utuh dua arah; diuji dengan DB dev saat ini |

Perkiraan total S0–S3: ±2 minggu kerja. Pekerjaan engine dilakukan di repo `viper-engine` lalu di-vendor ulang
(`npm --prefix apps/core run pack:engine`), sesuai aturan engine.

**Status implementasi S0–S3:** runtime SQLite memakai ledger migrasi terpisah untuk engine dan Pro. Startup memeriksa
versi, checksum, dan definisi schema untuk tabel, indeks, dan trigger. Engine sudah memakai SQLite untuk run/lease,
approval, idempotency, SSE/replay, koneksi MCP, recall, memori, dan learning. Pro memakai SQLite untuk akun dan sesi,
workspace dan progress, evolution, serta preferensi model. Penguncian proses ada di `instance.db` dan dilepas oleh OS
saat core berhenti.

**Bukti verifikasi** mencakup 23 tes integrasi SQLite dan 209 skenario integrasi engine lainnya untuk PostgreSQL,
9 regresi auth/workspace PostgreSQL, wizard PostgreSQL dengan kredensial yang sudah dites, serta launcher dan
`npm start` dari direktori kosong di Windows. Suite SQLite
memakai model fixture untuk resume approval dan worker, isolasi memori, dan pencabutan feedback. Tes Pro memeriksa
isolasi akun, transaksi sesudah proses dihentikan paksa, integritas hasil restore, dan penolakan saat salah satu
file database hilang. Build produksi menggunakan font dari dependensi Next.js agar dapat dibangun tanpa Google Fonts.
Workflow CI menjalankan migrasi SQLite pada Windows, macOS, dan Linux. Hasil native macOS/Linux serta paritas
semua skenario PostgreSQL pada SQLite tetap menjadi kriteria rilis lintas platform. S4 transfer PostgreSQL ↔ SQLite
masih opsional.

## 5. Alur target setelah S3 (dan PLAN-AUTH-ONBOARDING P1–P2)

1. `launch-windows.cmd` / `launch.sh` menyiapkan dependensi dan `.env` dengan secret acak. Tanpa database yang
   sudah dikonfigurasi, launcher membuka **Database (Opsional)** sebelum core. Tombol penyimpanan lokal membuat
   SQLite dan menjalankan migrasi. Untuk PostgreSQL, launcher menguji koneksi dan menjalankan
   migrasi hanya setelah pengguna mengonfirmasi. Kegagalan tetap di layar database agar pengguna bisa memperbaiki isian.
2. Browser terbuka di `http://localhost:3100`. Belum ada owner → `/setup` (kode sekali pakai tercetak di terminal).
3. Wizard: buat owner (email + password) → pilih provider model + API key (disimpan terenkripsi di DB) → ringkasan
   kesehatan (DB, model, Python) → selesai.
4. Langsung masuk ke `/chat` sebagai owner. Start berikutnya membuka `/login` (atau langsung `/chat` bila sesi masih
   berlaku).

## 6. Risiko

| ID | Risiko | Mitigasi |
| --- | --- | --- |
| Q1 | `node:sqlite` experimental: API bisa berubah antar versi Node | dibungkus di `SqlPool`; versi Node dipatok di `engines`; `better-sqlite3` sebagai cadangan di balik antarmuka yang sama |
| Q2 | Trigger yang terlewat → invariant tidak dijaga di SQLite | tabel padanan 40 trigger di S1, satu test per guard, suite integrasi per driver |
| Q3 | Dua set SQL menyimpang seiring waktu | gerbang paritas: setiap perubahan adapter wajib hijau di dua driver; aturan di `AGENTS.md` |
| Q4 | Transaksi panjang menahan penulis tunggal (UI terasa lambat) | transaksi pendek (sudah pola engine), `busy_timeout`, ukur di eval S3 |
| Q5 | Pengguna multiuser memakai SQLite lalu kena batas konkurensi | peringatan di `viper_status`; `db:export/import` (S4) untuk pindah ke PostgreSQL |
| Q6 | Data dev saat ini di PostgreSQL | tidak berubah: `VIPER_DB_HOST` terisi → tetap PostgreSQL; pindah hanya bila diminta (S4) |

## 7. Di luar cakupan

- Pencarian semantik/vektor (tidak dipakai hari ini).
- Replikasi atau server SQLite jarak jauh.
- Mengganti PostgreSQL di instalasi Docker/tim.

## 8. Keputusan pemilik

1. SQLite default untuk instalasi baru, PostgreSQL untuk Docker/tim/multiuser (bagian 3.8–3.9)? **Diusulkan: ya.**
2. Driver `node:sqlite` bawaan (tanpa dependency) dengan konsekuensi label experimental di Node 22? **Diusulkan: ya.**
3. Lingkungan dev pemilik saat ini tetap di PostgreSQL (Laragon) sampai S4, atau langsung pindah ke SQLite setelah S3?
4. Urutan: S0–S3 dikerjakan sebelum AUTH-ONBOARDING P1–P2, atau paralel (onboarding tidak bergantung pada driver DB)?
