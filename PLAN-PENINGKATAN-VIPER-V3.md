# Rencana Peningkatan & Stabilisasi Viper V3: Multi-Agent Execution Plan

Tanggal: 2026-12-10 · Target Utama: `viper-pro` (`D:\Development\App\viper-pro`) + `viper-engine` (`D:\Development\App\viper-engine`) · Kompatibilitas Terjaga: `viper-host` (`D:\Development\App\viper-host`)

**Tujuan.** Membereskan seluruh bug kritikal (`P0`/`P1`/`P2`) hasil audit menyeluruh pada `viper-engine` dan `viper-pro`, lalu mengeksekusi peningkatan teknologi & logika AI (Wave 1–3) agar Viper menjadi agen AI yang deterministik, cepat, hemat cache/token, stabil lintas restart, multi-agent hidup, dan berstandar protokol model/MCP modern — dengan struktur kerja terpartisi agar **beberapa AI agent dapat mengerjakan paralel tanpa bentrok**.

---

## R1. Revisi Engine (2026-12-10) — Verdict, Gate & Urutan Baru

> Ditulis setelah review terhadap source `viper-engine` (working tree 2026-12-10). Berlaku untuk item `engine-*`; item `pro-*` belum direview di revisi ini. Bila bertentangan dengan bagian di bawah, **bagian R1 ini yang berlaku**.

**Verdict:** **LAYAK dikembangkan, dengan revisi.** Batch 1 (P1) dilanjutkan dengan urutan dan cakupan baru di bawah. **Wave 2 & Wave 3 untuk engine DITANGGUHKAN** sampai Gate R1-0 dan R1-1 lulus serta ada baseline terukur. Tidak ada item yang dibatalkan permanen kecuali dinyatakan di R1.3.

### R1.0 Gate R1-0 — Wajib sebelum pekerjaan engine baru (BLOCKING)

Temuan: `viper-engine` punya **60 file belum di-commit** (57 modified, 3 untracked, +981/−171) di atas commit `56e7595`. Paket terpasang `viper-engine-0.1.0-9b6e81db8f0b5486.tgz` dibangun dari tree kotor ini, sehingga Batch 0/Hang/P1 yang ditandai `[x]` belum reproducible dari git.

- [ ] Pecah perubahan menjadi commit per track (`engine-runtime`, `engine-context`, `engine-models-stream`, `engine-durable-mcp`), pesan commit mengacu ID item plan.
- [ ] Jalankan `npm run check` + `tests/integration/sqlite/*.test.ts` di tree bersih; catat angka.
- [ ] Repack dari commit bersih; catat hash tgz baru + commit SHA di bagian 0.
- [ ] Baru setelah itu boleh membuat worktree/branch per agent.

### R1.1 Baseline & target terukur (wajib untuk menilai sukses)

Baseline (ledger `viper_usage`, 2 hari s/d 2026-12-10): 1.101 model call, ~94,0 jt input token, ~0,77 jt output token; `qwen4-max` 650 call, rata-rata **~84 rb input token/call**, cache read ~94%.

Target usulan (diukur dengan skenario benchmark yang sama, sebelum vs sesudah):

| Metrik | Target |
|---|---|
| Token dihanguskan oleh reservasi `source: 'unavailable'` untuk call yang gagal sebelum byte pertama stream | 0 |
| Rata-rata input token/call pada skenario multi-tool | turun ≥ 15% (tanpa menurunkan cache hit di bawah 90%) |
| Cache hit ratio | tidak turun > 2 poin persen setelah perubahan discovery |
| Query DB per event `persistEvent` | turun (angka absolut diukur dulu sebelum target ditetapkan) |

Setiap PR engine wajib melampirkan angka sebelum/sesudah untuk metrik yang disentuh.

### R1.2 Urutan prioritas engine yang baru

1. **Gate R1-0** (di atas).
2. **P1-A3** — akurasi `TokenBudget`/`RunControl`. Paling langsung berdampak ke keluhan token. Catatan desain: `token-budget.ts:41-43` sengaja menghitung reservasi penuh saat usage `unavailable`; ubah menjadi **refund hanya bila call gagal sebelum ada byte stream** (pasti tidak ditagih). Setelah stream dimulai, tetap konservatif. Wajib tes RED dulu.
3. **P1-A1, P1-A4** — kecil, jelas, ada tes.
4. **P1-D1** — prioritaskan lease fencing `createAgentPort`, penghapusan query paralel di satu `tx`, dan urutan `continueRun` (kebenaran). Penggabungan refresh lease ganda di `events.ts:14,20` = optimasi kecil, ikut di item ini.
5. **P1-B1 (cakupan direvisi, lihat R1.3)** + bagian "urutan tool stabil" dari W1-B1.
6. **P1-A2 (cakupan direvisi, lihat R1.3)**.
7. **P1-C1 sisa, P1-D2 sisa** — kerjakan bila model/MCP terkait dipakai aktif.
8. Setelah 1–7 lulus + baseline: buka kembali **W1-A1** (paralel read-only) dan **W3-D1** (journal inkremental), masing-masing dengan target dari R1.1.

### R1.3 Perubahan cakupan per item

- **P1-A2 — DIPERSEMPIT.** `discovery/controller.ts:103-111` sengaja mengizinkan pemanggilan langsung tool yang ada di katalog terotorisasi (discovery = hemat konteks, bukan izin). Jangan memblokir semua tool yang belum di-activate. Cakupan baru: tolak hanya tool yang **sebelumnya ditolak/di-drop/di luar katalog terotorisasi**; pertahankan auto-load untuk tool katalog yang sah. Tes kontrak harus mengunci kedua perilaku.
- **P1-B1 — DIPERSEMPIT.** Batas jumlah & token tool aktif **sudah ada** (`activate()` menolak dengan `active_schema_budget`). Sisa: (a) perbaiki ekstraksi kata kunci `search.ts:32` (bukan `JSON.stringify(inputSchema)` mentah); (b) **eviksi LRU hanya jika terbukti menguntungkan**: eviksi mengubah daftar tool di prefix prompt dan dapat memecah prompt cache (cache hit saat ini ~94%). Putuskan berdasarkan pengukuran R1.1, bukan asumsi.
- **W1-B1 — DIPECAH.** Ambil "static-first/stable tool ordering" ke langkah 5 R1.2. BM25F penuh ditunda sampai perbaikan `search.ts` diukur kurang memadai.
- **W2-B1 — Pilot opt-in tersedia.** Riset pada bagian 8 mengukur hasil tool sebesar **82,8% dari byte riwayat tersimpan** pada sampel Qwen, dan **84,9%** pada cek ulang ledger. Preview Pro 4 KiB menghasilkan estimasi biaya **33,1% lebih rendah per tugas sukses** pada A/B sintetik dengan model nyata (§8.8). Ukur dampak produksi dan cache write Anthropic sebelum memutuskan default serta artifact store di Engine.
- **W2-C1 (OpenAI Responses API) — DITANGGUHKAN.** Model aktif saat ini `qwen4-max` lewat endpoint kompatibel OpenAI Chat; tidak ada manfaat langsung. Buka kembali bila model OpenAI native menjadi model utama.
- **W2-C3, W2-E1, W3-D3 — DITANGGUHKAN** sampai benchmark gate W3-F1 tersedia untuk membuktikan manfaat.
- **W3-A1 — DIREVISI.** Parameter `tier` pada `agent_spawn` sudah tersedia; hapus dari cakupan. Sisa: `agent_message`, `CancelHub`.
- **W3-D2 (`LISTEN/NOTIFY`) — TETAP, prioritas rendah.** Relevan karena Pro memakai `pg` (`apps/core/package.json`), tetapi kerjakan setelah W3-D1 dan setelah latensi wakeup polling terukur sebagai masalah.

### R1.4 Aturan proses tambahan

- Satu PR = satu item plan; perbaikan bug (Batch 1) tidak boleh dicampur dengan fitur Wave.
- Setiap perubahan perilaku runtime dimulai dengan tes yang gagal (RED) di `tests/unit` atau `tests/contract`.
- Repack engine hanya dari commit bersih; hash tgz + commit SHA dicatat di bagian 0.

---

## 0. Status Baseline & Batasan Tetap

### Sudah Selesai & Terverifikasi (Fase 1 — Audit Awal GPT)

- [x] **P1-1 (`outcome.ts` / `continue.ts` / `state.ts`)**: Status `completed` / `recovered_tool_failures` kini mensyaratkan kesesuaian argumen kanonik (`canonicalJson`) dan panggilan sukses di batch asisten yang lebih baru (`laterCall.batch > failedCall.batch`), serta menjaga `report.tool` & `dispatchState` pada `decodeReport`. (`npm run check` `viper-engine`: `462/462` unit, `177/177` contract).
- [x] **P1-2 (`recovery.ts` + `resilient-gateway.ts` / `binding.ts` / `dynamic.ts`)**: `viper-engine` menjadi satu-satunya pemilik retry logis. `transientRetryWait` menghormati `failure.retryable`; `ResilientModelGateway` memakai `DEFAULT_RETRIES = 0` serta menandai `retryable: false` saat `!result.ok && streamed`; `createProModelBinding` & `DynamicModelManager.bridgeBinding` mengunci `retries: 0`.
- [x] **P1-3 (`types.ts` / `recovery.ts` / `context.ts` / `run-loop.ts` / `driver.ts` / `session.ts` / `events.ts` / `state.ts`)**: `ModelRecoveryState` (`parseRecoveryState`) dan event `model_recovery_updated` dipersistensikan lewat round-trip checkpoint SQLite/Postgres sehingga kuota retry & eskalasi `maxOutputTokens` tidak reset saat resume (`46 pass, 0 fail, 1 skipped` Postgres-only test di `durable-driver.test.ts`).
- [x] **P1-4 (`anthropic/replay-cache.ts` / `to-request.ts` / `canonical-json.ts`)**: O(N²) prefix hashing dilewati saat `cache.size === 0` dan memakai `createAssistantKeyLookup` linear saat `cache.size > 0` (benchmark lokal 498 pesan turun dari ~957 ms ke `0.153 ms` cache kosong / `40.518 ms` cache hangat).
- [x] **Pack & Integrasi Pro**: Perbaikan Fase 1 + Batch 0/Hang/P1 terverifikasi setelah repack `viper-engine-0.1.0-9b6e81db8f0b5486.tgz` (`viper-engine npm run check`: `lint: 0 violation(s)`, `architecture: 0 violation(s)`, `docs: 0 violation(s)`, `468/468` unit, `179/179` contract, `eval:validate` pass; `tests/integration/sqlite/*.test.ts`: `47 pass, 0 fail, 1 skipped`). Artifact terpasang: `D:\Development\App\viper-pro\apps\core\vendor\viper-engine-0.1.0-9b6e81db8f0b5486.tgz` (`apps/core/package.json`, `apps/core/vendor/engine.json`).

### Batasan Non-Negotiable (Jangan Diubah Tanpa Instruksi Baru)

1. **Batas riwayat 25 giliran** **belum perlu diubah** berdasarkan keputusan pemilik saat ini.
2. **Kompatibilitas `viper-host`**: `viper-host` masih memakai `viper-engine-0.1.0-8705abbffc517078.tgz` dan tidak menjadi target utama saat ini, tetapi perubahan di `viper-engine` **tidak boleh memutus kontrak publik** yang dipakai `viper-host` (`createConfiguredModelBinding`, `createViperEngine`, opsi di `engine-options.ts`).
3. **Database & API Auth**: Jangan pernah mencetak atau meng-commit isi `.env` / `VIPER_API_TOKEN`. Gunakan skema/migrasi resmi + update `ENGINE_SCHEMA_VERSION` bila menambah migrasi Postgres.

---

## 1. Protokol Koordinasi Multi-Agent (Wajib Dibaca Sebelum Mengambil Tugas)

Proyek ini sudah memiliki papan klaim terpusat (`.viper/state/work-claims.json`) yang dipakai bersama oleh agent eksternal (Claude Code, Codex/GPT, Gemini, Antigravity) dan tool internal Viper (`work_claim` / `work_claims`).

### Aturan Klaim & Eksklusivitas

1. **Cek klaim aktif sebelum menyentuh kode:**
   ```powershell
   cd D:\Development\App\viper-pro
   npm run claims -- list
   ```
2. **Klaim Track/Task beserta file yang disentuh sebelum mengedit:**
   ```powershell
   npm run claims -- claim <nama-agent> <track-atau-task-id> --files "path/a.ts,path/b.ts" --note "Mengerjakan P0-A1" --ttl 90
   ```
   *(Catatan: `claims.mjs` keluar dengan exit code `2` jika ada konflik area dengan agent lain — hentikan dan pilih task lain bila konflik.)*
3. **Resource Lock Berseri (HANYA 1 agent per waktu):**
   - `engine-repack` -> wajib diklaim sebelum menjalankan `npm run pack:engine` + `npm --prefix apps/core ci` + update `apps/core/package-lock.json`.
   - `pro-restart` -> wajib diklaim sebelum restart service Pro.
   - `contracts` -> wajib diklaim sebelum mengedit `D:\Development\App\viper-engine\src\contracts\*`.
   - `migrations` -> wajib diklaim sebelum menambah file migrasi Postgres (`adapters/persistence/postgres/migrations/*.sql`) atau mengubah `ENGINE_SCHEMA_VERSION`.
   - `plan-v3-status` -> wajib diklaim sebentar hanya saat menandai `[x]` di file ini jika dua agent selesai bersamaan (atau perbarui hanya baris milik track masing-masing).
4. **Lepas klaim setelah verifikasi lulus:**
   ```powershell
   npm run claims -- release <nama-agent> <track-atau-task-id>
   ```

### Pembagian Track Paralel (Disjoint File Ownership)

Enam agent dapat bekerja **bersamaan secara aman** dengan memilih track berbeda di bawah ini:

| Track ID | Fokus Domain | Kepemilikan Direktori Eksklusif | Ketergantungan Lintas-Track |
|---|---|---|---|
| **Track A** (`engine-runtime`) | Runtime loop, tool execution, budget, control | `viper-engine/src/agent/runtime/*`, `src/agent/execution/*`, `src/agent/policies/*` | Tandai `[CONTRACT]` jika ubah `contracts/*` |
| **Track B** (`engine-context`) | Compaction, context estimator, tool discovery, recall | `viper-engine/src/agent/context/*`, `viper-engine/src/agent/discovery/*`, `viper-engine/src/application/recall/*` | Koordinasi ringan dengan Track E untuk hint konteks |
| **Track C** (`engine-models-stream`) | Adapter Anthropic/OpenAI/Gemini, streaming, SSE, http-client | `viper-engine/src/adapters/models/*`, `src/bootstrap/*model*`, `src/application/streaming/*`, `src/entrypoints/http/sse/*`, `src/adapters/http-client/*` | Sinkron dengan Track E (`apps/core/src/models/*`) pada Wave 2 |
| **Track D** (`engine-durable-mcp`) | Durable driver, worker, Postgres/SQLite store, sub-agent port, MCP client | `viper-engine/src/application/durable/*`, `src/application/worker/*`, `src/application/runs/*`, `src/application/api/*`, `src/adapters/persistence/*`, `src/adapters/mcp/client/*` | Klaim `migrations` untuk perubahan skema SQL |
| **Track E** (`pro-core`) | Pro model bindings, `smart-gateway`, `proactive-context`, `memory`, `engine-options` | `viper-pro/apps/core/src/*`, `viper-pro/apps/core/tests/*` | Perubahan fitur Engine perlu menunggu `Gate-Pack` selesai |
| **Track F** (`pro-ui-eval`) | Web UI streaming/observability & paired eval benchmark | `viper-pro/apps/ui/src/*`, `viper-pro/apps/core/scripts/eval/*` | Ikuti event SSE yang sudah tersedia dari Track C/E |

### Aturan Kode Ketat (`viper-engine` & `viper-pro`)

- **`viper-engine` (`scripts/lib/code-checks.mjs` & `dependencies.mjs`):**
  - Maksimum **180 baris fisik** per file di `src/agent/runtime/*`; **300 baris** untuk source `src/*` lainnya; **400 baris** untuk file tes `tests/*.test.*`; **300 baris** untuk file `.md` di dalam repo `viper-engine`.
  - Maksimum **60 baris** per fungsi/metode dan kompleksitas siklomatik **<= 10** (`if`, `?:`, `for`/`while`, `catch`, `case`, `&&`, `||`, `??`, default parameter, `?.`).
  - Dilarang `any`, `eval`, `@ts-ignore`, `@ts-nocheck`.
  - **DAG Ketergantungan Lapisan (`dependencies.mjs`):**
    - `contracts -> {contracts}`
    - `shared -> {shared}`
    - `agent -> {contracts, shared, agent}`
    - `application -> {contracts, shared, agent, application}`
    - `adapters -> {contracts, shared, adapters}` *(dilarang impor lintas-keluarga adapter)*
    - `entrypoints -> {contracts, application, entrypoints}`
    - `bootstrap -> all src/`, `src/index.ts -> {bootstrap, contracts}`
- **`viper-pro` (`AGENTS.md` / `CONTRIBUTING.md`):**
  - Maksimum **300 baris** per file `apps/core/src/*`, **60 baris** per fungsi, kompleksitas **<= 10**.
  - Jalankan `npm run check:ui` dari path huruf besar `D:\Development\App\viper-pro` di Windows.
  - Setiap perbaikan bug **wajib disertai tes yang gagal sebelum fix dan lulus sesudah fix**.

### Papan Status Agen (Diisi oleh Agent yang Mengambil Track)

| Track | Agent / Model | Branch / Worktree | Klaim Aktif | Task IDs Aktif | Status | Verifikasi Terakhir |
|---|---|---|---|---|---|---|
| Track A (`engine-runtime`) | _unassigned_ | - | - | `P0-A1..` | `READY` | - |
| Track B (`engine-context`) | _unassigned_ | - | - | `P0-B1..` | `READY` | - |
| Track C (`engine-models-stream`) | _unassigned_ | - | - | `P1-C1..` | `READY` | - |
| Track D (`engine-durable-mcp`) | _unassigned_ | - | - | `P0-D1..` | `READY` | - |
| Track E (`pro-core`) | _unassigned_ | - | - | `P0-E1..` | `READY` | - |
| Track F (`pro-ui-eval`) | _unassigned_ | - | - | `W3-F1..` | `WAITING_WAVE2` | - |

---

## 2. Batch 0 — Stabilisasi Bug Kritis (P0)

> Prioritas tertinggi sebelum atau sejajar awal Wave 1. Setiap item memiliki akar masalah dan lokasi file yang sudah terverifikasi langsung pada source.

### 2.1 Track A — `engine-runtime` (P0)

- [x] **P0-A1 — Perbaiki double-emission & korupsi history di `holdForApproval`**
  - **Selesai:** Menambahkan `cancelHeldPlans` + set `answered` di `D:\Development\App\viper-engine\src\agent\execution\execute-calls.ts` sehingga call `rejected` yang sudah ter-emit tidak terulang dan call held lainnya dibatalkan sekali dengan `reports` ter-update; tes baru di `tests/unit/runtime/cancellation.test.ts` lulus.

- [x] **P0-A2 — Tangkap abort/budget di native, agent, memory, dan client tools tanpa menggantung `toolCalls`**
  - **Selesai:** Ekstrak `D:\Development\App\viper-engine\src\agent\runtime\auxiliary-batch.ts`, pasang guard `control.check()` + penangkapan `BudgetExceeded`/`RunInterrupted` beserta synthetic tool failure results di `hybrid-tools.ts`, `agent-tools.ts`, `memory-tools.ts`, `client-tools.ts`, `run-loop.ts`, dan settlement `[agent_wait, agent_cancel]` (`open === 0`); tes baru di `hybrid-tools.test.ts` dan `client-tools.test.ts` lulus.

### 2.2 Track B — `engine-context` (P0)

- [x] **P0-B1 — Perbaiki kolaps compaction proaktif & `closingContextBudget`**
  - **Selesai:** `compactRetained` di `D:\Development\App\viper-engine\src\agent\context\prepare.ts` mencoba `budget` (`compactAtTokens`) pada jalur non-aggressive sebelum fallback ke window 1M, dan `closingContextBudget` di `src/agent/runtime/prepare-model.ts` menjaga ruang minimum prompt di atas `framingReserveTokens + closingOutput`; tes di `tests/unit/context/budgeting.test.ts` lulus.

- [x] **P0-B2 — Hentikan mutasi `ToolCall.arguments = { _compacted: true }` yang menghapus locator Pro di Stage 2 intra-turn compaction**
  - **Selesai:** `compactedArgs` di `D:\Development\App\viper-engine\src\agent\context\intra-turn.ts` mempertahankan field locator kecil (`path`, `startLine`, `endLine`, `offset`, `limit`) saat meringkas argumen besar; `budgeting.test.ts` & `intra-turn.test.ts` lulus.

### 2.3 Track D — `engine-durable-mcp` (P0)

- [x] **P0-D1 — Pulihkan run yang terkunci di `taskClosing: true` pasca-crash**
  - **Selesai:** `recover()` di `D:\Development\App\viper-engine\src\application\durable\recovery.ts` menghapus `session.state.taskClosing` ketika memulihkan panggilan model closing yang masih `modelPending` pasca-crash; tes crash-recovery baru di `tests/integration/sqlite/task-tokens.test.ts` lulus.

- [x] **P0-D2 `[MIGRATION]` — Selesaikan deadlock AB-BA Postgres pada trigger `settle_agent_runs`**
  - **Stabilisasi 2026-12-11.** `PostgresRunJournal.commit` memakai urutan lock root → child sebelum menjalankan perintah transaksi. Tes PostgreSQL menahan lock parent dan mengadu penyelesaian melalui jurnal dengan pembatalan child. Konflik revisi ditangani tanpa `40P01` dan tanpa migrasi tambahan.
  - **Selesai:** `PostgresRunStore.mutate` sudah mengunci ancestor top-down (`lockAncestorsTopDown`). Migrasi `0023_agent_ancestor_lock.sql` mengganti kunci parent-tunggal di `settle_agent_runs` (0022) dengan kunci rantai ancestor root -> leaf yang sama, sehingga settlement/pembatalan konkuren satu pohon selalu searah kunci; `ENGINE_SCHEMA_VERSION = 23`. Tes konkurensi Postgres `tests/integration/postgres/agent-deadlock.test.ts` (3 tes: tree settlement+cancellation, parent-cancel vs child-settle, sibling wake) lulus tanpa `40P01`. Catatan: penulis SQL langsung di luar store wajib mengunci ancestor top-down dulu (baris target terkunci sebelum trigger BEFORE fires, jadi trigger tidak dapat mengurutkan ulang kunci baris penulis eksternal); semua tulis status terminal produksi lewat `mutate`. Verifikasi: engine `npm run check` (unit `468/468`, contract `179/179`, lint/arch/docs `0`) + `test:integration` `272/272`.

### 2.4 Track E — `pro-core` (P0 + Hang Claude Pro Sonnet)

- [x] **P0-E0 (Diagnosa Insiden Sonnet Hang) — Timeout & stream cleanup pada `binding.ts` + Claude bridge proxy**
  - **Selesai:** Hapus bypass `anthropic` di `D:\Development\App\viper-pro\apps\core\src\models\binding.ts` sehingga Anthropic memakai `ResilientModelGateway` (`retries: 0`, `firstEventTimeoutMs = 300s`, `idleTimeoutMs = 120s`, explicit return type `Gateway`). Perbaiki `D:\Development\App\viper-pro\apps\core\src\integrations\claude\bridge-proxy.ts` & `bridge.ts` (`clientRes` `close` / `clientReq` `aborted` -> `req.destroy()`, upstream inactivity timeout `360s` -> `504`, `proxyRes` `error`/`aborted` stream cleanup, serta guard `!clientRes.headersSent` di `req.on('error')`). Terverifikasi offline di `tests/resilient-gateway.test.mjs` dan `tests/claude-bridge-hardening.test.mjs`.

- [x] **P0-E1 — Pakai `baseToolName()` di `supersede.ts` & `thrashing-guard.ts` untuk tool ber-namespace `os__*`**
  - **Selesai:** Seluruh pengecekan di `D:\Development\App\viper-pro\apps\core\src\runtime\supersede.ts` dan `thrashing-guard.ts` kini menormalkan nama tool memakai `baseToolName()`; tes di `tests/thrashing-guard.test.mjs` lulus.

- [x] **P0-E2 — Perbaiki `recordRecoveredPitfall` agar tidak gagal diam-diam setelah pitfall pertama**
  - **Selesai:** `recordRecoveredPitfall` di `D:\Development\App\viper-pro\apps\core\src\runtime\proactive-context.ts` menyertakan fingerprint rule 6-hex di judul + lookup `expectedRevision`, dan `D:\Development\App\viper-pro\apps\core\src\memory\store.ts` (`isRevisionConflict`) mengizinkan pembaruan baris kedaluwarsa tanpa konflik revisi; tes SQLite di `tests/project-memory.test.mjs` lulus.

---

## 3. Batch 1 — Bug P1/P2 Terverifikasi (Kesempurnaan Akurasi & Streaming)

> Sebaiknya dibereskan paralel oleh masing-masing track sebelum/sambil menjalankan Wave 1, karena berdampak langsung ke ketepatan anggaran token, approval, streaming UI, dan cache hit.

### 3.1 Track A — `engine-runtime` (P1)

- [x] **P1-A1 — Penegakan `finalAnswerStop` & budget/schema untuk native + `client__*` tools** *(DITANGGUHKAN 2026-12-11: diukur 0 manfaat nyata — lihat status)*
  - `outcome.ts` + `hybrid-tools.ts:53` + `client-tools.ts`: ikutkan kegagalan native & client tool ke `finalAnswerStop` / pelacakan pemulihan.
  - `model-decision.ts` + `client-tools.ts`: pastikan tool `client__*` ikut melewati `RunBudget.propose` dan validasi skema JSON sebelum eksekusi.
  - **Status research 2026-12-11 (DIUKUR, TIDAK LAYAK):** Pro tidak memasang port `clientTools` (grep src nihil) → bagian client **0 efek**. Native (`agent_*`/`viper_memory_*`): 49 run, 172 call, 4 error di 3 run; **0 false-completed asli** — satu-satunya kandidat berstatus completed ternyata notice deferral approval yang kemudian di-retry sukses (menghitungnya sebagai gagal justru membuat `partial` palsu). Buka kembali bila client tools dipasang atau native failure asli muncul.
- [ ] **P1-A2 — Blokir bypass discovery oleh `index.find()` pada `withRepairedArguments` & `planCall`** *(Revisi R1: cakupan dipersempit — lihat R1.3)*
  - `model-decision.ts`, `execution/plan-call.ts`, `discovery/controller.ts:108-112`: tolak pemanggilan tool yang belum di-activate atau sebelumnya ditolak/dropped alih-alih diam-diam menemukannya melalui `index.find()`.
- [x] **P1-A3 — Sinkronisasi akurat `RunControl`, `TokenBudget`, dan klasifikasi batas output** *(Revisi R1: prioritas engine #1 setelah Gate R1-0 — lihat R1.2)*
  - `control.ts:23,31`: jangan timpa stop reason `deadline_exceeded` bila `caller` signal abort menyusul kemudian.
  - `token-budget.ts` + `task-tokens.ts:73-75`: selesaikan bentrok `!tokens.enabled` (`MAX_SAFE_INTEGER`) dengan `sharedTaskTokenBudget` pada child run, dan jangan hanguskan kuota `reserved` permanen saat panggilan gagal (`source: 'unavailable'`).
  - `model-step.ts`: balik urutan atau perbaiki cek `assertOutputTokens` vs `workResult` (output yang di-clamp tidak boleh salah diklasifikasikan sebagai `model_output_limit`), tambahkan `total_output_limit` ke `closingCannotFinish`, panggil `transientRetryWait` di `finalStepDecision`, dan pastikan langkah selalu ditutup rapi saat `budget_boundary`.
  - `budget.ts`: pastikan `RunBudget.correction` membedakan kode penolakan MCP (`missing_required`, `ambiguous_reference`) secara tepat dari penolakan umum `rejected`.
  - **Status 2026-12-10 (DITUTUP, cakupan direvisi setelah audit kode):** DIKERJAKAN — (1) engine `8452448`: `ModelFailure.unbilled` + `TokenBudget.settle` mengembalikan reservasi bila call gagal sebelum byte stream (usage terlapor tetap menang); (2) engine `4f5ba5f`: `RunControl.check()` — alasan stop pertama menang, `deadline_exceeded` tidak ditimpa `cancelled` (tes RED→GREEN `tests/unit/runtime/run-control.test.ts`). DILEWATI dengan alasan: `total_output_limit`→`closingCannotFinish` (akan memetakan ke `token_limit` → notice & status `partial` salah); `assertOutputTokens` vs clamp (tak terjangkau: `shouldClose`/`canFit` menjamin tak di-clamp); `correction()` sudah menghitung `missing_required`/`ambiguous_reference`; `sharedTaskTokenBudget` default `false` di Pro; `transientRetryWait` di final step (akan melewati batas langkah).
- [x] **P1-A4 — Pertahankan batas tiga pertanyaan Viper Ask per run**
  - Engine menghitung pertanyaan terstruktur milik run aktif, termasuk saat worker melanjutkan setelah restart. Balasan teks dan steering tidak menghapus hitungan. Saat `allowFreeText` dimatikan, masukan harus menunjuk pilihan yang tersedia.
  - Tes HTTP PostgreSQL melanjutkan run dengan worker baru setelah setiap balasan teks, memeriksa penolakan pertanyaan keempat, dan mengonfirmasi run baru mendapat hitungan terpisah.

### 3.2 Track B — `engine-context` (P1)

- [x] **P1-B1 — Hapus token noise `inputSchema` mentah & tambahkan batas eviksi `ToolDiscovery`** *(Revisi R1: batas aktif sudah ada; eviksi bersyarat pengukuran — lihat R1.3. DITANGGUHKAN 2026-12-11: diukur TIDAK LAYAK, bukan diimplementasi — lihat status)*
  - `discovery/search.ts:32`: ekstrak kata kunci dari `name`, `description`, nama properti (`properties` keys), dan deskripsi parameter daripada mentokenisasi `JSON.stringify(inputSchema)` mentah.
  - `discovery/controller.ts:132-146`: tambahkan batas maksimum tool aktif + eviksi LRU di `activate()` agar daftar definisi tool di akhir run panjang tidak membengkak tanpa kendali.
  - **Status 2026-12-11 (DIUKUR, TIDAK LAYAK — DITANGGUHKAN):** Benchmark relevansi atas katalog nyata 50 tool `OS_TOOLS_DEFINITIONS` + 36 query realistis (`searchCatalog`, top-1/MRR@5): **current** (`name+desc+JSON.stringify(inputSchema)`) **75,0%/0,856**; **spec plan** (ekstrak name+desc+kunci properti+deskripsi param, buang raw JSON) **72,2%/0,838 → MERUGIKAN**; **stopword konservatif** (buang sintaks JSON saja, pertahankan nama properti/deskripsi/enum) **75,0%/0,855 → netral**. Nama properti raw JSON menyumbang frekuensi term berguna; membuangnya menggeser normalisasi panjang BM25 (regresi nyata: `run a shell command`→`os_info`, `create a git worktree`→`os_git_worktree_merge`). Premis "raw inputSchema = noise" tidak terbukti. Eviksi sudah dibatasi `activeMaxTokens`/`maxActiveTools`; LRU tambahan berisiko cache hit 88–94% (R1 tangguhkan). Baseline token (`model_calls`): avg input 111.989/call (7 hari), cache hit 88,8%, qwen4-max ~94%. Keluhan "tools tidak ketemu" bersifat behavioral (`search_tools` 0 panggilan; SSH = skill bukan tool), bukan kualitas search. Buka kembali hanya dengan bukti pengukuran manfaat.

### 3.3 Track C — `engine-models-stream` (P1)

- [x] **P1-C1 — Perbaiki konfigurasi Anthropic (`BASE_URL`), `prompt-cache`, dan guard kemampuan model** *(DITUTUP 2026-12-11 — keputusan owner: tidak perlu; parsial try/catch serialisasi sudah selesai)*
  - *(Parsial selesai)* `adapters/models/anthropic/gateway.ts`: `toAnthropicParams` sudah dipindah ke dalam `try/catch` agar error serialisasi menghasilkan typed `ModelResult`.
  - **Sisa:**
    - `bootstrap/model-config.ts:51-63`: baca `ANTHROPIC_BASE_URL` / override endpoint dari `models.json` dalam `parseModelConfig`.
    - `adapters/models/anthropic/to-request.ts:125-127`: hanya kirim `thinking: { type: 'adaptive' }` dan `output_config.effort` jika model target mendukung.
    - `adapters/models/anthropic/prompt-cache.ts:23-26,40`: tangani aman saat `stableToolCount === 0` atau blok teks kosong.
- [x] **P1-C2 — Perbaiki streaming delta (`reasoning_delta` / `tool_call_delta`), `monitorIdle`, & urutan SSE**
  - *(Sebagian besar selesai)* `pro/apps/core/src/models/resilient-gateway.ts:74` (`monitorIdle` mengabaikan `text_delta`/`tool_call_delta` kosong), `anthropic/gateway.ts` (relay `thinking_delta`/`signature_delta` sebagai `reasoning_delta`), `bootstrap/streaming-model.ts` (chunking >16KB aman UTF-16 tanpa memotong surrogate), `adapters/http-client/events.ts` + `codec.ts` (dekode `client_tool.request`), dan `entrypoints/http/sse/handler.ts` (`subscribeLiveDeltas` sebelum `replay.open` + guard `writableEnded`).
  - **Progres Web.** Web meminta frame sementara `run.progress` lewat header `X-Viper-Run-Progress: 1`. Frame berkorelasi dengan langkah model dan membawa fase berpikir atau menyiapkan panggilan tool. Teks jawaban, argumen eksekusi, dan cursor replay tetap mengikuti kontrak masing-masing. Potongan stream kosong tidak memperpanjang timer idle.
  - **Verifikasi.** 545 tes unit dan 179 tes kontrak Engine lulus. Tes integrasi SSE PostgreSQL memverifikasi akses, opt-in, dan replay. `npm run verify` di Viper Pro mencatat 0 pelanggaran sumber, 484 tes Web lulus, 738 tes Core lulus, dan 15 tes launcher lulus.

### 3.4 Track D — `engine-durable-mcp` (P1)

- [ ] **P1-D1 — Optimalkan `persistEvent`, perbaiki urutan `continueRun`, dan amankan `createAgentPort`**
  - **Pemulihan diverifikasi.** Operasi spawn, wait, dan cancel memakai lease parent di transaksi yang sama. Resume membaca laporan dari tautan wait yang tercatat. Uji SQLite dan PostgreSQL menutup host saat parent menunggu dua child run dan memastikan kedua laporan sampai pada host baru. Tes lintas kanal memutus SSE Web dan membuka ulang Core saat Ask dan approval masih menunggu.
  - `application/durable/events.ts`: hapus refresh lease ganda per event dan hindari reload penuh `checkpoint-reader.ts` di tiap pemancaran event (gunakan state sesi di memori yang terikat lease saat ini).
  - `application/durable/continue.ts`: panggil `materializeAmendments` sebelum `resumeBatch`, dan pastikan cabang error `catch` membungkus hasil dengan `withLimitNotice`.
  - `application/durable/agents.ts`: tambahkan lease fencing pada operasi agent port, hilangkan query paralel di atas satu objek transaksi `tx` yang sama, tangani duplikasi ID argumen pada `agent_wait`, dan pastikan `awaitedReports` tidak mengembalikan child run yang belum di-await.
- [x] **P1-D2 — Batas kapasitas & `AbortSignal` pada `McpConnectionPool`** *(DITANGGUHKAN 2026-12-11: research — manfaat rendah pada skala saat ini; lihat status)*
  - *(Parsial selesai)* `adapters/mcp/client/connection-pool.ts`: `retireLive` & verifikasi generation mencegah stale-version cleanup menimpa pembukaan koneksi baru yang paralel serta menutup koneksi lama yang tergantikan.
  - **Sisa:** teruskan `signal` ke dalam `connectMcp` pada `boundedOpen`, serta tambahkan batas `maxSize`, eviksi LRU, dan idle TTL.
  - **Status research 2026-12-11 (DIUKUR, manfaat rendah — DITANGGUHKAN):** DB produksi: **4 server (semua `streamable_http`, tanpa stdio/subprocess), 11 koneksi (8 owner, semua ready, 0 revoked), hanya 4 koneksi dipakai** (`conn-os-admin-dev` 13.100 call dominan; 7 idle). Skala kecil + semua HTTP → `maxSize`/LRU/idle TTL hanya menghemat resource minor (tanpa handle subprocess yang bocor). `signal`: `session.open` sudah dibatasi `client.connect(transport, {timeout: connectTimeoutMs})` dan `boundedOpen` pakai `withDeadline(connectTimeoutMs)`; propagasi signal hanya berguna bila signal pembatalan run di-plumb ke pool (perubahan kontrak lebih besar) — opens koneksi jarang (cached). Kesimpulan: item sisa bersifat precautionary untuk skala besar, bukan kebutuhan saat ini. Buka kembali bila koneksi membengkak (ratusan) atau ada server stdio (subprocess).

### 3.5 Track E — `pro-core` (P1)

- [x] **P1-E1 — Hentikan penghancuran `AssistantReplayCache` antar-delivery di `DynamicModelManager`**
  - **Selesai:** `DynamicModelManager.resolveRunModel` di `D:\Development\App\viper-pro\apps\core\src\models\dynamic.ts` menggunakan `this.currentBinding` saat model cocok dan cache `pinnedBindings` (maks 16 entri, dibersihkan saat `rebindCurrent()`); terverifikasi di `tests/resilient-gateway.test.mjs`.
- [x] **P1-E2 — Perbaiki `ChatGptPlanGateway.streaming` & urutan kalkulasi konteks `smart-gateway`**
  - **Selesai (streaming):** `apps/core/src/models/chatgpt/gateway.ts` kini `capabilities.streaming: true` dan merelay tiap event SSE sebagai pulse `reasoning_delta` (tanpa teks, never executable) lewat `readCompletedResponse(result, pulse)` di `stream.ts`, sehingga `ResilientModelGateway` melihat progres dan tidak mem-abort stream hidup pada `firstEventTimeoutMs` 300s. Tes `tests/chatgpt-streaming.test.mjs` (metadata+pulse, pulse per event, stream lambat tidak di-abort) lulus.
  - **Selesai (budget konteks):** seluruh pipeline smart (stabilizer, steering notes, defuse, placement `<viper_run_context>`, guidance dinamis, recall hints, canonical) dipindah ke hook `projectObservations` yang dipanggil Engine di dalam `prepareContext` SEBELUM estimasi token & `TokenBudget.reserve`, sehingga injeksi diperhitungkan anggaran. Kontrak Engine `projectObservations` ditambah parameter opsional `request: ModelRequest` (additive, host-safe; `viper-host` tidak mengimplementasikannya) di `contracts/models/gateway.ts` + `agent/context/prepare.ts`. Analisis pra-injeksi di-stash per `modelCallId` agar `generate` memberi self-check/pitfall histori yang sama; `generate` hanya menjalankan side-effect dan meneruskan request yang sudah diproyeksikan (tanpa injeksi ganda). Self-check tidak lagi menyuntik notes ke prompt (keputusan 2026-11-30, biaya token nol). Tes `tests/smart-gateway-projection.test.mjs` lulus. Verifikasi: repack `847368c51c39b6c6`, Pro `check` (distribution/typecheck/lint `0`), core test `677 pass / 13 skipped` (1 fail browser flaky-under-load, lulus 5/5 isolasi), build sukses.
- [x] **P1-E3 — Kalibrasi window, potongan histori turn-1, & agregasi delta `RunContextMemory`** *(parsial selesai; sisa DIUKUR 2026-12-11 TIDAK LAYAK — DITANGGUHKAN, lihat status)*
  - *(Parsial selesai)* `apps/core/src/runtime/run-context-placement.ts`: `RunContextMemory.update()` mencegah penimpaan delta berulang pada `anchorId` yang sama serta tidak menambah newline ke `sent` saat delta kosong (lolos `tests/run-context-placement.test.mjs`).
  - **Sisa:**
    - `apps/core/src/models/context-window.ts:6,10`: evaluasi fallback `DEFAULT_WINDOW = 1_000_000` dan caching mtime baca `models.json`.
    - `apps/core/src/runtime/engine-options.ts:80-82`: evaluasi `inheritedHistoryTokens: 20_000` pada turn-1 di bawah `compactAtTokens`.
    - `apps/core/src/models/context-calibration.ts`: evaluasi batas atas `margin`.
  - **Status 2026-12-11 (SISA DIUKUR, TIDAK LAYAK — DITANGGUHKAN, bukan diimplementasi):** Dari `model_calls` nyata (10.629 provider call): **0** kegagalan `context_length_exceeded` dan **0** call melampaui window teresolusi untuk semua model. `compactAtTokens = 102.000` (softTarget `COMPACTION_TARGET 120k × 0.85`) membatasi compaction terlepas dari window, jadi fallback `DEFAULT_WINDOW = 1M` tidak berbahaya (hampir semua model jatuh ke 1M, tetapi softTarget dominan; max input 771k masih < 1M dan sukses). Kalibrasi `VIPER_COMPACTION_CALIBRATION` **off default** → margin 0.85 fallback, 0 manfaat aktif. Cache mtime `loadModelsConfig` terukur **0,25 ms/panggil** (≈2,65 s total sepanjang 10.629 call) — negligible vs latency model berdetik-detik. `inheritedHistoryTokens: 20k` tak terukur manfaatnya. Kesimpulan: sub-item sisa **tidak menurunkan token/call secara terukur** (compaction sudah 102k; avg input 111.989/call, cache hit 88,8%). Lever token sesungguhnya = menurunkan `COMPACTION_TARGET` / mengaktifkan kalibrasi (keputusan konfigurasi, berisiko cache hit 88–94%) — di luar cakupan kode P1-E3. Buka kembali hanya dengan bukti pengukuran manfaat.
  - **Uji awal 2026-12-11.** Replay DeepSeek Flash mencatat penghematan input saat menurunkan target. Commit `f5fbf6c` memilih 85k berdasar probe retensi path. Uji ekstraksi berikutnya menemukan fakta yang hilang setelah kompaksi pada 85k. Versi canary di bawah menjadi jalur rollout 85k.
  - **Canary recall record JSON.** Default 102k berlaku untuk run baru. `VIPER_TOOL_RECALL_CANARY=true` memberi run baru Qwen `deepseek-v4.1-flash` jatah recall 2048 byte. Target turun ke 85k jika semua pasangan ID record dan atribut yang terdeteksi cocok dengan hasil tool JSON dan muat dalam jatah recall. Nilai yang sudah padat atau terpotong disertakan bersama ID pesan sumber. Replay implementasi terhadap riwayat tersanitasi menghasilkan **40/40** jawaban benar dengan sekitar **432 ribu token input**, dibanding **34/40** dengan sekitar **538 ribu token** pada baseline 102k. Data usage tersedia lokal di `artifacts/codex-compaction-real-engine-live.json`.
  - **Pengukuran cakupan.** Shadow replay read-only menemukan 3 dari 1.061 panggilan di 62 root run memenuhi syarat recall. Satu panggilan turun dari 19.714 ke 13.851 token konteks perkiraan. `viper_context_recall` mencatat alasan, target, dan estimasi konteks. Gabungkan lewat `modelCallId` dengan input dan cache read di ledger. Canary tetap opt-in. Ringkasan tanpa teks percakapan tersedia di `artifacts/codex-v3-canary-coverage.json`.

---

## 4. Wave 1 — Quick Wins: Kecepatan Eksekusi, Tool Discovery & Cache Hit

> Target: mempercepat wall-clock time tugas multi-file secara langsung dan mempertahankan prompt cache hit rate tinggi.

- [x] **W1-A1 (`engine-runtime`) — Eksekusi paralel untuk read-only MCP/native tools + non-blocking approval batch** *(DITANGGUHKAN 2026-12-11: research — paralel read-only dampak wall-clock negligible; lihat status)*
  - **File:** `viper-engine/src/agent/runtime/hybrid-tools.ts`, `src/agent/execution/execute-calls.ts`, `src/agent/execution/plan-call.ts`.
  - **Desain:** Kelompokkan batch panggilan tool berdasarkan sinyal keamanan (`annotations.readOnlyHint === true` pada MCP tool atau daftar read-only native yang eksplisit, dengan batas konkurensi terukur mis. `MAX_PARALLEL_READS = 4`). Pertahankan urutan deterministik saat memasukkan `tool_call_reported` ke `history` (`batch` index order) agar prefix cache & replay deterministik. Untuk batch campuran approval + read-only non-mutating, jangan tahan tool read-only independen bila aman diselesaikan terlebih dulu.
  - **Verifikasi:** Tes konfirmasi bahwa 4 panggilan `readOnlyHint: true` berjalan konkuren (`< 2x` single latency, bukan `4x`) sementara urutan `history` tetap identik dengan urutan `toolCalls` model.
  - **Status research 2026-12-11 (DIUKUR, paralel read-only NEGIGIBLE):** Dari `tool_call_attempts` produksi nyata: **1.499 batch read-only** (≥2 call); sequential sum **343.057 ms** vs parallel max **246.464 ms** → hemat **96,6 s TOTAL sepanjang riwayat (1.341 run) ≈ 0,07 s/run**, speedup aggregate hanya **1,39×**. Tool read-only cepat (`os_file_read` p50 31 ms, `os_grep` p50 60 ms) vs model call berdetik-detik → paralelisasi hemat ~64 ms/batch, tak berarti terhadap durasi run. Benchmark I/O lokal 2–3× tidak transfer ke wall-clock tugas. Bagian "non-blocking approval batch" = UX, belum diukur. **Kesimpulan: paralel read-only TIDAK LAYAK sebagai quick-win kecepatan**; tahan kecuali ada bukti batch tool lambat yang dominan.

- [ ] **W1-B1 (`engine-context`) — Tool Discovery v2 (BM25F Terstruktur + LRU + Static-First Cache Ordering)**
  - **File:** `viper-engine/src/agent/discovery/search.ts`, `src/agent/discovery/controller.ts`, `viper-engine/src/agent/runtime/prepare-model.ts` (atau lokasi penyusunan `modelTools`).
  - **Desain:**
    1. Ganti skoring token sederhana dengan BM25F ringan berbobot per field (`name` > `title/aliases` > `description` > nama argumen skema) + fallback fuzzy/trigram untuk salah ketik.
    2. Pastikan daftar tool yang dikirim ke model selalu mengurutkan **static/pinned tools** lebih dahulu diikuti **active discovered tools** dalam urutan yang stabil agar KV cache prefix definisi tool tidak pecah setiap ada tool baru diaktifkan.
    3. Terapkan batas maksimal active tools dan eviksi LRU untuk tool yang sudah lama tidak dipanggil.
  - **Verifikasi:** Tes unit relevansi pencarian untuk minimal 15 skenario query ambigu/Bahasa Indonesia-Inggris & tes stabilitas urutan prefix tool setelah `activate()` berulang.

- [ ] **W1-E1 (`pro-core`, koordinasi store dengan `engine-durable-mcp` jika lewat DB) — Persistensi `ContextCalibration`, `CompactionStabilizer`, & `RunContextMemory`**
  - **File:** `viper-pro/apps/core/src/models/context-calibration.ts`, `apps/core/src/runtime/compaction-stabilizer.ts`, `apps/core/src/runtime/run-context-placement.ts`, tabel/berkas state di `apps/core/src/storage` atau `.viper/state`.
  - **Desain:** Saat Pro restart atau ganti proses worker, data kalibrasi token per provider/model, anchor `CompactionStabilizer`, dan ringkasan `RunContextMemory` hilang karena hanya di `Map` RAM. Persistensikan per `modelId` / `conversationId` dengan write-behind debounced + batas TTL/ukuran agar restart tidak memicu reset kalibrasi & memecah prefix cache.
  - **Verifikasi:** Tes unit/integrasi round-trip save -> reload store baru memulihkan faktor kalibrasi & stabilizer state persis sama.

---

## 5. Wave 2 — SOTA AI Architecture: Adapters Modern, Live Streaming, Compaction & Hybrid Memory

> **Revisi R1:** item engine di Wave 2 DITANGGUHKAN sampai Gate R1-0/R1-1 lulus. Lihat R1.3 untuk status per item.

> Target: menjadikan kualitas penalaran, streaming UX, efisiensi konteks jangka panjang, dan memori Viper setara/melampaui agen AI modern.

- [ ] **W2-C1 (`engine-models-stream` + koordinasi Pro binding) — OpenAI Responses API Adapter (`responses.stream`)**
  - **File:** Folder baru `viper-engine/src/adapters/models/openai-responses/*` (terisolasi dari `adapters/models/openai/*` sesuai aturan DAG adapter), `src/bootstrap/openai-model.ts`, `src/bootstrap/model-config.ts`.
  - **Desain:** Implementasikan adapter berbasis endpoint `/v1/responses` dengan streaming event (`response.output_text.delta`, `response.function_call_arguments.delta`, reasoning items), penyimpanan/replay **encrypted reasoning content** antar giliran tool call pada model reasoning OpenAI, `prompt_cache_key` deterministik per percakapan, serta fallback aman ke Chat Completions untuk server OpenAI-compatible lama.
  - **Verifikasi:** Contract test Replay & Streaming OpenAI Responses (multi-step tool call + encrypted reasoning round-trip + usage `cached_tokens`), patuh batas `<= 300` baris/file & kompleksitas `<= 10`.

- [ ] **W2-C2 (`engine-models-stream` + `pro-core`) — Upgrade Native Gemini & Antigravity SOTA Adapter**
  - **File:** `viper-pro/apps/core/src/models/antigravity/request.ts`, `client.ts`, `gateway.ts`; serta `apps/core/src/models/gemini/*` (atau adapter Gemini di Engine bila diekstrak).
  - **Desain:**
    1. Aktifkan streaming SSE nyata (alih-alih `streaming: false` blocking `generateContent`) lengkap dengan parsing `thoughtSignature`, `thought` deltas (`reasoning_delta`), dan `functionCall`.
    2. Petakan `request.effort` secara akurat ke `thinkingConfig` (`thinkingBudget` / `thinkingLevel`) sesuai kapabilitas model.
    3. Tambahkan dukungan `responseSchema` (output terstruktur JSON), multimodal penuh (image/audio/PDF), dan dukungan opsional Gemini Context Caching (`cachedContents`) untuk prefix sistem/tool yang besar.
  - **Verifikasi:** Tes unit request mapping (`effort` -> `thinkingConfig`, `responseSchema`, `thoughtSignature` replay) + streaming mock SSE multi-chunk + `npm run check:core`.

- [ ] **W2-C3 (`engine-models-stream` + `engine-durable-mcp` + `pro-ui-eval`) — Durable `AssistantReplayCache` & Live Reasoning/Tool-Call Streaming**
  - **File:** `viper-engine/src/adapters/models/anthropic/replay-cache.ts`, kontrak `MessageDelta` / SSE di `src/entrypoints/http/sse/*`, `src/application/streaming/*`, `apps/core/src/models/dynamic.ts`, dan UI komponen stream di `viper-pro/apps/ui/src/*`.
  - **Desain:**
    1. Sediakan port/backend persisten untuk `AssistantReplayCache` sehingga `thinking` blocks & signature provider bertahan melampaui proses restart atau pergantian gateway.
    2. Pastikan `reasoning_delta` dan `tool_call_delta` (nama tool + argumen progresif bertahap yang disaring/disanitasi) mengalir live dari model adapter -> `ResilientModelGateway` -> `processDeltas` -> SSE -> Web UI, sehingga pengguna tidak melihat layar membeku selama tool argumen besar/berpikir panjang.
  - **Verifikasi:** Tes contract streaming end-to-end (SSE emitting text + reasoning + tool call progress delta) & Vitest UI untuk render delta bertahap.

- [ ] **W2-B1 (`engine-context` + `pro-core`) — LLM-Assisted Structured Compaction & Tool-Output Artifact Store**
  - **Status riset:** mulai dari pilot teks dan pengukuran pada §8.5–8.6.
  - **File:** `viper-engine/src/agent/context/summary.ts`, `prepare.ts`, port summarizer opsional di `contracts/*` / `agent/context/*`, plus store artifact di `viper-pro/apps/core/src/runtime/*` atau `viper-engine/src/application/durable/*`.
  - **Desain:**
    1. Saat output tool melebihi ambang aman (mis. > 8 KB log/diff/file), simpan payload utuh ke **Artifact Store** ber-ID dan sisipkan ringkasan + head/tail + ID artifact di riwayat agar agen tetap bisa membuka rentang baris tertentu on-demand tanpa membanjiri konteks.
    2. Perkaya `summarizedPrefix` agar memakai template terstruktur (`<goal>`, `<decisions>`, `<modified_files>`, `<open_errors>`, `<next_steps>`) dengan dukungan hook summarizer LLM beranggaran hemat (fallback otomatis ke `prefixDigest` ekstraktif bila gagal/timeout).
  - **Verifikasi:** Evaluasi komparasi compaction ekstraktif vs terstruktur pada skenario bugfix multi-file 15+ giliran: fakta file & error terakhir tidak hilang pasca-compaction.

- [ ] **W2-E1 (`engine-context` + `pro-core`) — Hybrid Vector+FTS Memory (`Recall v2`), `ProcedureBank` Terpisah, & Background `Dreaming`**
  - **File:** `viper-pro/apps/core/src/memory/search.ts`, skema migrasi memori Core, `viper-engine/src/application/recall/relevance.ts`, `viper-pro/apps/core/src/runtime/proactive-context.ts`, dan modul baru `dreaming`.
  - **Desain:**
    1. Aktifkan pencarian hybrid nyata pada `memory/search.ts` (dense vector cosine + BM25/FTS5 + Reciprocal Rank Fusion + recency decay), menggantikan pencocokan substring `strpos`/`instr` di `relevance.ts`.
    2. Pisahkan tabel/koleksi **`ProcedureBank`** (pelajaran tool/kode/auto-pitfall milik agen) dari **`memory_notes`** (preferensi & fakta eksplisit milik user) sehingga auto-pitfall tidak pernah mencemari memori pribadi pengguna.
    3. Tutup feedback loop `SelfCheckGate` -> catat apakah saran/pitfall benar-benar membantu keberhasilan, serta tambahkan background worker **Dreaming** (berjalan saat idle) untuk menggabungkan catatan duplikat, menurunkan bobot catatan kadaluarsa, dan mendeteksi kontradiksi.
  - **Verifikasi:** Tes unit RRF hybrid recall (kueri sinonim lintas bahasa tanpa kata kunci persis), tes isolasi query `memory_notes` vs `ProcedureBank`, dan tes idempotensi siklus `Dreaming`.

---

## 6. Wave 3 — High-Throughput Worker, Multi-Agent Hidup & Protokol MCP vNext

> **Revisi R1:** item engine di Wave 3 DITANGGUHKAN sampai Gate R1-0/R1-1 lulus, kecuali W3-D1 yang dibuka kembali di R1.2 langkah 8. `tier` pada W3-A1 sudah tersedia.

> Target: menghilangkan latency polling, membuat delegasi antar-agen interaktif, dan mendukung kemampuan MCP terbaru.

- [ ] **W3-D1 (`engine-durable-mcp`) — Incremental `DurableSession` Journal & Batched Event Persistence**
  - **File:** `viper-engine/src/application/durable/session.ts`, `events.ts`, `driver.ts`, adapter persistence SQLite & Postgres.
  - **Desain:** Kurangi write amplification per langkah dengan melakukan flush incremental hanya delta state/events terbaru alih-alih menulis ulang snapshot penuh berkali-kali dalam satu turn, serta gabungkan event non-blocking beruntun dalam satu transaksi DB.
  - **Verifikasi:** Benchmark SQLite/Postgres lokal menunjukkan penurunan jumlah kueri DB per giliran tool minimal 50% sambil tetap lolos penuh `tests/integration/sqlite/durable-driver.test.ts`.

- [ ] **W3-D2 (`engine-durable-mcp`) — Postgres `LISTEN/NOTIFY` Push Wakeup & DB-Scheduled Retry (`available_at`)**
  - **File:** `viper-engine/src/application/worker/loops.ts`, store antrean run Postgres/SQLite (migrasi bila butuh `available_at` baru jika belum ada).
  - **Desain:**
    1. Ganti loop polling `500ms / 5s` pada Postgres dengan channel `LISTEN/NOTIFY` ketika run di-queue, di-wake, atau mendapat steering/approval input, dengan timer fallback jarak jauh (mis. 15–30s) untuk keandalan.
    2. Offload penantian exponential backoff (`TRANSIENT_RETRY_DELAYS_MS`: 5s, 15s, 30s, 60s) ke timestamp `available_at` di DB sehingga slot worker bebas mengerjakan run lain selama jeda retry.
  - **Verifikasi:** Tes integrasi wakeup latensi `< 50 ms` dari API `startRun`/`wake` ke claim worker + simulasi worker membebaskan slot selama jeda retry transient.

- [ ] **W3-A1 (`engine-runtime` + `engine-durable-mcp`) — Live Multi-Agent Coordination v2 (`agent_message`, `tier`, `CancelHub`)**
  - **File:** `viper-engine/src/agent/runtime/agent-tools.ts`, `src/application/durable/agents.ts`, `src/contracts/*` (`[CONTRACT]`).
  - **Desain:**
    1. Tambah tool/aksi `agent_message` untuk mengirim pesan arah/klarifikasi ke sub-agent yang sedang berjalan melalui jalur aman `run_steering_inputs`.
    2. Tingkatkan `agent_wait` dengan mode `any` (bangun segera setelah sub-agent pertama selesai) dan `timeoutMs` kooperatif.
    3. Tambah `allocateAgentBudget` + parameter opsional `tier` (`fast` / `balanced` / `deep`) untuk memilih kelas model sub-agent sesuai bobot subtugas, serta `CancelHub` untuk mempropagandakan pembatalan parent run secara otomatis ke seluruh pohon descendant.
  - **Verifikasi:** Tes end-to-end multi-agent (spawn 2 child -> `agent_wait(any)` -> `agent_message` -> parent cancel merambat membunuh semua child).

- [ ] **W3-D3 (`engine-durable-mcp`) — Modern MCP Client Protocol (`progress`, 401 Refresh, `resources`, `elicitation`, Circuit Breaker)**
  - **File:** `viper-engine/src/adapters/mcp/client/session.ts`, `connection-pool.ts`, `gateway.ts`, `catalog.ts`.
  - **Desain:**
    1. Dukung callback `onprogress` dari `tools/call` MCP dan teruskan ke runtime event agar operasi tool panjang menampilkan progres nyata.
    2. Dukung refresh token OAuth 401 di tengah sesi + retry terkendali pada level transport session tanpa mematikan run sebelum autentikasi gagal permanen.
    3. Dukung `subscribeResource` + notifikasi perubahan resource/tool (`notifications/tools/list_changed`), kerangka `elicitation` & `sampling` yang terikat kebijakan persetujuan host, serta circuit breaker per server MCP pada `McpConnectionPool`.
  - **Verifikasi:** Tes adapter MCP dengan mock transport untuk progress notifications, 401 token refresh mid-session, resource update invalidation, dan circuit breaker trip/half-open recovery.

- [ ] **W3-F1 (`pro-ui-eval`) — UI Live Reasoning/Progress & Paired Benchmark Gate**
  - **File:** `viper-pro/apps/ui/src/*`, `viper-pro/apps/core/scripts/eval/*`.
  - **Desain:**
    1. Render `reasoning_delta`, progres argumen `tool_call_delta` / `onprogress` MCP, dan pohon status sub-agent secara rapi (kolapsibel, tidak memicu layout thrashing) di Web UI Pro.
    2. Tambah skenario paired benchmark di `apps/core/scripts/eval/benchmark.mjs` / `benchmark-conversation.mjs` untuk memvalidasi gate per Wave: tingkat keberhasilan >= baseline, `prefix_break` yang bisa dihindari = `0`, cache hit & TTFT membaik.
  - **Verifikasi:** `npm run check:ui` (Vitest + ESLint + Typecheck) lulus dari `D:\Development\App\viper-pro`, ditambah laporan JSON hasil benchmark sebelum vs sesudah Wave.

---

## 7. Gerbang Integrasi & Matrix Verifikasi (Copy-Paste Ready)

Setiap kali Track A/B/C/D menyelesaikan batch perubahan di `viper-engine`, sinkronkan ke `viper-pro` melalui **1 agent pemegang lock `engine-repack`** dengan urutan tepat berikut:

```powershell
# 1. Verifikasi penuh di viper-engine (selalu wajib)
cd D:\Development\App\viper-engine
npm run check
# Jika menyentuh durable / SQLite / Postgres:
npm run test:integration
# Atau khusus tes SQLite saja:
node --import tsx --test tests/integration/sqlite/*.test.ts

# 2. Klaim lock sebelum repack ke viper-pro
cd D:\Development\App\viper-pro
npm run claims -- claim <nama-agent> engine-repack --note "Sync viper-engine Wave X" --ttl 30

# 3. Pack tarball & install lockfile ulang di apps/core
cd D:\Development\App\viper-pro\apps\core
npm run pack:engine
npm ci --ignore-scripts --no-audit --no-fund

# 4. Verifikasi penuh monorepo viper-pro (dari path huruf besar D:\...)
cd D:\Development\App\viper-pro
npm run verify
npm --prefix apps/core run build

# 5. Lepas lock setelah semua check hijau
npm run claims -- release <nama-agent> engine-repack
```

> **Catatan Akhir Pelaporan Agent:** Sesuai `AGENTS.md`, tugas **belum selesai** sebelum agent menjalankan perintah verifikasi relevan setelah edit terakhir dan mengutip hasil aktual (jumlah `# pass`, `# fail`, `# skipped`, atau output `check` tanpa mengarang angka), lalu melepas klaim `npm run claims -- release`.

---

## 8. Riset biaya loop dan konteks (2026-12-11)

Rangkuman riset `qwen-loop-cost` dari [artefak lokal](artifacts/loop-cost-research-verdict.md), dengan cek ulang agregat SQLite dan hasil replay. Angka byte riwayat, estimasi konteks, dan usage provider berasal dari sampel yang disebutkan.

### 8.1 Sumber volume riwayat dan input

- Pada snapshot Qwen, **hasil tool menyumbang 82,8% dari byte riwayat**. Sampel mencakup 1.230 run dan 10.620 panggilan, rata-rata 8,63 panggilan per run. Sonnet dan Opus menyumbang sekitar **73% input di luar cache read** pada snapshot itu (134 juta dari 182 juta token).
- Cek ulang ledger baca-saja menemukan **62,82 MB dari 73,96 MB (84,9%)** untuk hasil tool di antara pesan user, assistant, dan tool. Ledger pada saat cek mencatat 1.385 run, 11.629 panggilan, **1,312 miliar token input**, dan 253,84 juta token di luar cache read. Seluruh model Anthropic menyumbang **61,6%** dari kelompok terakhir pada snapshot ini.
- Untuk menilai biaya, pisahkan input biasa, cache read, cache write, dan output. Konversi ke biaya per tugas dengan tarif provider dan model yang berlaku pada eksperimen.

### 8.2 Target kompaksi dan recall JSON

- Pada checkpoint sintetis sekitar 94k, baseline 102k menjawab **5/5** fakta benar. Target 85k mengompak 22 hasil tool dan mendapat **0/5**. Uji kualitas perlu memeriksa nilai fakta pada jawaban, termasuk fakta di tengah hasil tool.
- Recall JSON pada replay tersanitasi meningkat dari **34/40 menjadi 40/40**, dengan input provider **538.293 → 432.019** (turun 19,7%). Pada uji pergantian tujuan, hasilnya **8/20 → 20/20**.
- Pada replay historis, **3 dari 1.061 panggilan (0,28%)** memenuhi syarat recall. Satu panggilan menghemat 5.863 token konteks perkiraan. **Verdict: pertahankan canary sebagai opt-in dan default 102k.** Cakupan menjadi syarat utama sebelum mempertimbangkan rollout lebih luas.

### 8.3 Stub `riwayat_konteks` dan retrieval

- Mengganti hasil besar dengan stub sekitar 150 byte memangkas **46,9%** dari prefix mentah dalam simulasi. A/B terhadap baseline yang sudah memakai kompaksi memberi hasil beragam. Divergensi cache pada dua sampel berubah dari **1,4% ke 7,5%** dan dari **21,9% ke 27,5%**.
- **Verdict: tunda stub minimal sebagai upaya penghematan.** Pertahankan retrieval eksplisit sebagai cara memulihkan detail, lalu uji retensi fakta bersama preview yang cukup informatif.

### 8.4 Cache Anthropic

- Pada sampel Qwen, median cache read per panggilan Anthropic mencapai **97,4%**. Sebagian kecil panggilan dengan cache read rendah menekan rata-rata agregat. Jeda lebih dari lima menit tercatat pada **0,6%** panggilan, sehingga penulisan ulang prefix pada jeda pendek layak diperiksa lebih dulu.
- Dengan bobot harga dalam simulasi Qwen, cache write menyumbang sekitar **76% indeks biaya input Anthropic**. **Verdict: ukur cache write dan penulisan ulang prefix per tugas**, bersama kualitas jawaban dan total biaya provider.

### 8.5 Preview hasil tool sejak ingestion — kandidat pilot

- Pada 13.431 hasil tool, simulasi cap **4 KB** mengurangi **46,7% byte mentah** dan memengaruhi 2.771 hasil. Cap 2 KB mengurangi 63,3% dan cap 8 KB mengurangi 32,3%. Media seperti base64 mendapat jalur penyimpanan dan retrieval tersendiri.
- A/B estimator **4 run dan 19 panggilan** melaporkan penghematan input bersih **5,3%**. Kompaksi terpicu pada 4/19 panggilan baseline dan 0/19 pada cap 4 KB. Pada 52 pasangan prefix, divergensi turun dari **8,1% ke 1,0%** dan full rewrite turun dari **3 ke 0**. Angka prefix berasal dari simulasi. Ukur usage cache provider pada pilot live.
- **Gate pilot:** jalankan baseline dan preview teks pada tugas identik dengan model yang sama. Seimbangkan urutan A/B dan B/A serta catat kondisi cache dingin dan hangat. Simpan hasil utuh dan sediakan locator untuk membuka rentang tertentu. Uji fakta di tengah hasil, rujukan baris, serta pergantian tujuan. Bandingkan kualitas jawaban, input, cache read/write, jumlah panggilan ulang tool, dan biaya per tugas sukses sebelum mengusulkan default baru.

### 8.6 Keputusan untuk W2-B1

Besarnya porsi hasil tool dalam riwayat mendukung pilot preview dan retrieval. Ukur juga kontribusinya terhadap prompt yang benar-benar dikirim, termasuk system prompt, definisi tool, hasil kompaksi, dan media. Gunakan jalur penyimpanan hasil besar yang sudah dipakai Pro sebagai titik awal. Hasil pilot dan kebutuhan retensi menentukan apakah Engine memerlukan artifact store tersendiri.

### 8.7 Urutan eksperimen

1. **Pilot preview teks 4 KiB dengan retrieval.** Hasil awal ada di §8.8. Pakai gate kualitas dan biaya di §8.5 saat memperluas benchmark berpasangan W3-F1.
2. **Bandingkan pemilihan model per jenis tugas.** Ukur biaya per tugas sukses pada kualitas yang setara.
3. **Kurangi loop berulang.** Temukan panggilan model dan tool yang berulang pada run panjang, lalu ukur perubahan pada tugas yang sama.
4. **Pertahankan recall JSON sebagai opt-in.** Ukur cakupan ulang setiap kali aturan recall diperluas.

Artefak pembanding: `artifacts/codex-compaction-ab-live-no-thinking.json`, `artifacts/codex-compaction-matrix-live-no-thinking.json`, `artifacts/codex-compaction-real-engine-live.json`, `artifacts/codex-compaction-real-engine-switch-live.json`, dan `artifacts/codex-v3-canary-coverage.json`.

### 8.8 Hasil pilot W2-B1 — preview 4 KiB

Pilot Pro diaktifkan lewat `VIPER_MCP_TEXT_PREVIEW_WORKSPACE_ID` untuk satu workspace private. Pilot mencakup `os_grep`, `os_directory_list`, dan pembacaan awal default `os_file_read`. Pemanggilan dengan rentang, opsi tampilan eksplisit, atau locator hasil sebelumnya memakai batas normal. Hasil utuh disimpan di `.viper/tmp/mcp-preview/` dengan nama berdasarkan SHA-256 isi. Penyimpanan per workspace dibatasi ke 128 hasil. Saat menyimpan hasil baru, Viper membersihkan artefak yang berumur lebih dari 24 jam sejak terakhir disimpan. Jika penyimpanan gagal, penuh, atau isi melebihi jendela baca 2 MiB, Viper memakai batas normal.

A/B live tanggal 11 Desember 2026 menggunakan DeepSeek V4.1 Flash di Alibaba Cloud Model Studio. Empat skenario sintetik dengan hasil awal `os_grep` dijalankan berpasangan, masing-masing dua giliran, dengan urutan baseline dan pilot bergantian. Skenario mencakup fakta yang langsung terlihat, fakta dekat batas preview, fakta di tengah yang harus dibuka dari locator, dan pergantian tujuan. Pengukuran mencakup 33 panggilan model.

| Metrik | Baseline | Pilot 4 KiB |
| --- | ---: | ---: |
| Tugas sukses | 8/8 | 8/8 |
| Fakta dengan kode dan nomor baris benar | 13/13 | 13/13 |
| Byte hasil awal dikirim | 59.265 | 20.480 |
| Token input provider | 83.137 | 43.311 |
| Token cache read | 59.904 | 30.464 |
| Token input tanpa cache | 23.233 | 12.847 |
| Token output | 1.048 | 1.426 |
| Panggilan model | 16 | 17 |
| Panggilan retrieval | 11 | 13 |
| Estimasi biaya per tugas sukses | US$0,001073 | US$0,000719 |

Input turun **47,9%** dan estimasi biaya per tugas sukses turun **33,1%** pada sampel ini. Empat panggilan pertama per varian mencatat nol cache hit dan memakai **16.222 → 7.273** token input. Semua panggilan berikutnya mencatat cache hit. Dua pembacaan tambahan muncul ketika fakta dekat batas keluar dari preview. Skenario yang bergantung pada artefak untuk membaca fakta di tengah mencatat penghematan biaya terkecil, **9,2%**. Uji HTTP terautentikasi juga memvalidasi locator hasil daftar direktori, pembacaan baris tengah artefak, dan kelanjutan pembacaan file. Cache write Anthropic dan dampak pada trafik produksi masih perlu diukur sebelum mengubah default atau memutuskan penyimpanan artefak di Engine.

Estimasi memakai tarif peak Singapore International. Skrip dan hasil per tugas tersedia di `artifacts/codex-w2-b1-live.mjs` dan `artifacts/codex-w2-b1-live.json`. [Tarif resmi Alibaba Cloud Model Studio](https://www.alibabacloud.com/help/en/model-studio/deepseek-v4-1-flash).

### 8.9 Ukuran katalog tool pada Claude Sonnet 5.5 — P1-B1

Run `3c462e9e` mencatat 23.834 token input, 23.830 cache write, nol cache read, dan nol hasil tool. Benchmark 11 Desember 2026 merekonstruksi 53 tool yang di-pin dari checkpoint melalui registrasi MCP lokal. Totalnya 61 definisi setelah menambah discovery dan tool bawaan Engine. Pesan uji bersifat sintetik. Endpoint `count_tokens` melaporkan **21.320** token dengan katalog baseline, **181** tanpa tool, **20.048** setelah penghapusan deklarasi draft-07 di akar skema MCP OS, dan **19.275** setelah enam deskripsi juga dipersingkat. [Penghitungan token Anthropic](https://platform.claude.com/docs/en/build-with-claude/token-counting)

Uji live akhir memakai empat skenario berpasangan dengan masing-masing dua giliran dan urutan varian bergantian. Varian regex memakai lima tool yang langsung tersedia, ditambah pencarian native. Tool lain tersedia melalui `defer_loading` dan hasil tool disimulasikan dari fixture.

| Metrik | Baseline | Skema ramping | Deferred regex |
| --- | ---: | ---: | ---: |
| Token panggilan pertama saat URL belum tersedia | 21.334 | 19.291 | 2.826 |
| Tugas sukses | 8/8 | 8/8 | 8/8 |
| Panggilan model / tool klien | 15 / 7 | 15 / 7 | 15 / 7 |
| Argumen atau pemilihan tool ditolak | 0 | 0 | 0 |
| Total token input | 322.593 | 292.062 | 52.792 |
| Token cache read | 233.350 | 210.877 | 32.433 |
| Token cache write | 84.854 | 76.682 | 12.245 |
| Estimasi biaya per tugas sukses | US$0,03148 | US$0,02872 | US$0,00725 |

Pro memakai skema ramping secara bawaan untuk tool MCP internal pada Anthropic. Varian ini menurunkan input **9,5%** dan estimasi biaya per tugas sukses **8,8%** pada benchmark. Batas argumen, daftar dan urutan tool, serta validasi MCP tetap berlaku. Telemetri gateway mencatat katalog model yang benar-benar dikirim. [Tarif resmi Anthropic](https://platform.claude.com/docs/en/about-claude/pricing)

Prototipe deferred regex menurunkan estimasi biaya **77,0%** dan lulus **8/8** pada dua uji live. Claude menemukan tool outline pada giliran pertama dan memakainya lagi tanpa pencarian kedua. BM25 hanya lulus **6/8** pada uji dengan instruksi penilaian yang sama. Pencariannya melewatkan tool outline pada kedua giliran dan memicu lima pemanggilan klien yang ditolak. Integrasi Engine dan uji replay lintas bahasa tercatat di §8.10. [Tool Search Anthropic](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool)

Pada ledger tujuh hari, enam sub-agent Anthropic memulai dengan **7.645–8.938 token input**. Estimasi skema mereka **1.465–1.924** pada `chars/4`, dibanding 12.165 pada run utama yang dilaporkan. Sampel ini menunjukkan profil tool sub-agent sudah lebih sempit.

Artefak lokal: `artifacts/codex-sonnet-tool-ab.mjs`, `artifacts/codex-sonnet-tool-final.json`, `artifacts/codex-sonnet-tool-replication.json`, dan `artifacts/codex-sonnet-tool-regex.json`.

### 8.10 Tool Search regex lintas bahasa dengan replay — P1-B1

Claude Sonnet 5.5 melalui API Anthropic langsung memakai Tool Search native saat katalog model memiliki setidaknya 30 definisi dan discovery lokal aktif. Definisi terpilih tetap disediakan sejak awal. Definisi lain dimuat saat dibutuhkan melalui `defer_loading`. Pengguna tetap menulis dalam bahasanya. Claude membentuk istilah pencarian internal dan dapat memakai discovery Viper dengan istilah padanan bila pencarian native meleset.

Gateway menyimpan blok hasil pencarian yang dipakai dalam giliran tool secara terenkripsi selama 72 jam. Saat replay, Engine memeriksa scope percakapan, panggilan asli, dan daftar tool saat ini. Referensi yang kehilangan akses dibuang. Jika replay hilang, sejumlah kecil tool sah yang sudah dipakai dapat dimuat langsung. Validasi argumen dan approval tetap melalui dispatcher Viper. [Tool Search Anthropic](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool)

A/B streaming memakai skema ramping sebagai baseline, 61 definisi, dan tiga tugas per variasi bahasa. Sampel mencakup Indonesia, Inggris, Spanyol, Jepang, Arab, dan campuran Indonesia–Inggris. Setiap skenario membuka ulang SQLite dan membuat gateway baru setelah panggilan tool indeks simbol pertama.

| Metrik | Skema ramping | Tool Search regex |
| --- | ---: | ---: |
| Tugas sukses | 18/18 | 18/18 |
| Skenario berhasil setelah simulasi restart | 6/6 | 6/6 |
| Panggilan model | 36 | 42 |
| Panggilan tool fixture yang ditolak | 0 | 6 |
| Total token input | 701.725 | 201.908 |
| Token cache read | 583.064 | 172.703 |
| Token cache write | 118.553 | 29.073 |
| Estimasi biaya per tugas sukses | US$0,02074 | US$0,00653 |

Input turun **71,2%** dan estimasi biaya per tugas sukses turun **68,5%**. Input turun pada masing-masing variasi bahasa. Enam panggilan tambahan terjadi saat model mencoba pembacaan atau pencarian teks umum sebelum menemukan tool indeks simbol. Hasil native diputar ulang pada 30 request lanjutan, dengan enam pencarian native untuk enam skenario. Uji kontrak memeriksa penolakan replay dari actor berbeda dan referensi tool yang sudah dikeluarkan dari katalog. [Tarif resmi Anthropic](https://platform.claude.com/docs/en/about-claude/pricing)

Artefak lokal: `artifacts/codex-sonnet-multilingual-engine.mjs` dan `artifacts/codex-sonnet-multilingual-stream-fixed.json`.

Paket Pro memakai Engine dari commit `89a13f3a86036479ff8c65629e6d25f26271f253` dengan SHA-256 `a42cb486e5cd490f4be36b96c135d624c4be5d5ec3070174c8eed6e584903589`.
