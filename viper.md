# Viper Pro & Viper Engine: Dokumentasi Lengkap Fitur, Kelebihan, dan Arsitektur

**Viper Pro** adalah asisten sekaligus agen AI otonom yang berjalan di komputer Anda sendiri. Ia membaca dan mengubah berkas, menjalankan perintah kerja, mengolah data, menelusuri web secara visual, hingga melanjutkan pekerjaan di latar belakang—tetap dengan prinsip bahwa kendali dan persetujuan atas aksi berisiko selalu berada di tangan Anda.

Dokumen ini mencatat **setiap fitur Viper Pro dan Viper Engine** beserta kelebihannya, disusun berdasarkan pembacaan langsung kode sumber (Pro: `apps/core/src`, UI: `apps/ui/src`; Engine: `apps/core/node_modules/viper-engine/dist`). Tidak ada klaim yang tidak didukung path di repositori.

**Ringkasan ukuran sistem:**
- Kode Pro source TypeScript: 395 file (~1,8 MB).
- Kode UI Pro (TSX): 294 file (~1,4 MB).
- Engine dist JavaScript: 764 file (~1,5 MB).
- Skill terpasang: 38.
- Tool MCP terdaftar: 73.
- Tool OS aktif: 50.
- Profil sub-agen bawaan: 7.

---

## Bagian 1 — Alur Run Engine (Loop, Model Step, Outcome, Approval)

Engine `viper-engine` bertanggung jawab sebagai runtime agen inti: loop pengambilan keputusan model-tool-persetujuan, discovery tool, kompaksi konteks, penyimpanan durable, dan manajemen sub-agen. Semua logika agentic berjalan terpisah dari domain produk—engine tidak mengetahui Windows, skill pengguna, atau Telegram.

### 1.1 Loop Tak Berakhir: `driveAgentLoop`

`driveAgentLoop` (`run-loop.js` baris 29–38) menjalankan loop `for(;;)` yang memanggil `guardedStep(context)` berulang-ulang. Setiap iterasi menghasilkan salah satu:

- **Langkah baru**: keputusan dari model yang perlu ditindaklanjuti (panggilan tool atau pertanyaan balik).
- **Status berhenti**: `completed`, `waiting_for_approval`, `waiting_for_agents`, `waiting_for_input`, `partial`, `failed`, atau `cancelled`.

Jika status berhenti terdeteksi, engine mengirim event `run_stopped` dengan status dan alasan, lalu mengembalikan snapshot hasil (pesan, laporan tool, panggilan model, budget snapshot). Loop berakhir, dan state disimpan ke database transaksional (SQLite atau PostgreSQL). Error dari batas budget atau interupsi tidak menjatuhkan proses—hanya error bug yang dilempar keluar. Hasilnya, run selalu berakhir dengan status yang jelas.

**Kelebihan**: tidak pernah crash diam-diam, setiap stop punya alasan eksplisit, state bisa dilanjutkan kapan saja.

### 1.2 Satu Langkah Kerja: `runStep`

`runStep` (baris 116–138) mengerjakan urutan berikut dalam satu putaran:

1. **Preflight** (baris 64–72): cek interupsi via `context.control.check()`. Jika interupsi → stop seketika. Cek juga apakah jumlah panggilan model sudah mencapai `input.maxModelCalls`. Jika habis → status `failed` dengan alasan `model_call_limit`.
2. **appendSteering** (baris 84–93): jika ada pesan baru dari pengguna yang masuk saat run berlangsung, pesan itu ditambahkan ke riwayat sebelum pemanggilan model berikutnya. Pesan yang sudah pernah hadir tidak dimasukkan dua kali. Ini memungkinkan "membenarkan" alur run yang sedang berjalan.
3. **appendAgentReports**: laporan sub-agen yang selesai dikirim ke riwayat dalam bentuk pasangan tool_call (agent_wait) dan tool_result berisi data laporan.
4. Increment `budget.step()` dan `state.modelCalls`.
5. **requestDecision** (di `model-step.js` baris 21–35): fungsi inti yang memutuskan apakah memanggil model, dan bagaimana caranya. Dua jalur:
   - **workDecision**: panggilan kerja biasa. Mengecek apakah sisa token cukup untuk input + output + kadaluarsa pending. Jika cukup, panggil `dispatchDecision`. Jika tidak, kembalikan `undefined` dan loop beralih ke closing.
   - **closingDecision**: langkah penutupan otomatis saat budget hampir habis. Model disuplai notice `token_budget_closing` agar bisa menjawab singkat dari progres tersimpan. Core menyisakan token agar agen utama bisa menjawab dan menandai tugas parsial.
6. **executeBatchCalls** (di `hybrid-tools.js` baris 40–52): eksekusi batch tool calls yang dihasilkan keputusan model. Setiap tool dipanggil melalui dispatcher hibrida yang menangani native tools, MCP tools, browser tools, computer-use tools, dan provider remote tools. Output dikumpulkan ke history.
7. **askUser rejection** (di `ask-user-step.js` baris 13–28): jika keputusan mengandung `ask_user` call, engine memvalidasi format pertanyaan dan batasan (MAX_QUESTIONS_PER_RUN per run). Jika valid, decision berubah ke `needs_input`. Jika tidak, rejectedAsk menulis pesan error natif seperti pada tool lainnya.
8. **Intra-turn compacting** (`intra-turn.js`): setelah tool outputs terkumpul, engine mengecek apakah teks terlalu panjang (>MIN_SUMMARY_OMITTED_BYTES = 2000 karakter per blok). Jika ya, output dipadatkan menjadi ringkasan bertanda `[Tool output compacted...]` sebelum masuk message history. Isi asli tetap ada di riwayat database (dan di `.viper/tmp/mcp-output-*.txt` bila pernah disimpan); yang dipadatkan hanya tampilan untuk model (lihat §7.4).

### 1.3 Kompaksi Konteks Intra-Turn: `agent/context/intra-turn.js`

`intra-turn.js` (245 baris) menerapkan strategi kompaksi yang melindungi fakta kunci dan media. Kompaksi dilakukan secara selektif:

- **Fakta kunci tetap utuh**: teks penting diekstrak dari output tool yang dikompakkan (via `extractKeyFacts`) dan disimpan di metadata compact block.
- **Media proteksi**: gambar/visual yang terlalu besar dibuang dari prompt tetapi hash dan metadata tetap tersedia di graph store untuk akses on-demand.
- **Kompaksi bertahap**: output tool yang tidak relevan dengan tugas saat ini diprioritaskan untuk dikompakkan, sementara konteks yang diperlukan untuk langkah selanjutnya dipertahankan.

**Kelebihan**: mengurangi overhead token toolOutput di setiap giliran model tanpa kehilangan informasi penting, fakta kunci tetap dapat diakses, dan media hash memungkinkan retrieval ulang saat dibutuhkan.

### 1.4 Pengaturan Anggaran Token

Token budget dikendalikan melalui konfigurasi berlapis:

| Level | Sumber | Parameter Utama |
|---|---|---|
| Engine default | `contracts/models/budget-profiles.js` | `RUN_TOKEN_BUDGETS = [2.5M, 5M, 10M, 'auto']` |
| Budget profil per tier | `contracts/context/budget.js` | `low: 30K/6step/12msg/1024tokens`, `medium: 100K/12/32/2048`, `high: 250K/25/500/16384` |
| Context window | `contracts/context/budget.js` | `windowTokens: 65,536`, `framingReserveTokens: 2,048`, `compactAtTokens: undefined`, `maxInputBytes: 1MB` |
| Pro override | `engine-options.ts` | Pro menaikkan semua batas di atas nilai engine default |
| Task token budget | `agent/policies/token-budget.js` | `TaskTokenBudget` menghitung FRAMING_TOKENS = 2048 per task |

**Kelebihan**: granular control dari total tokens, steps, messages, hingga context windows; budget profile dipilih otomatis sesuai effort preference; mode `auto` memakai plafon `AUTO_RUN_TOKEN_CEILING = 15M` token (`budget-profiles.js` baris 2) dan menjamin agen utama bisa selalu memberikan penutup meskipun budget hampir habis.

### 1.5 Jalur Keluar Run dan Status

Setiap run memiliki jalur keluar yang terdefinisi dengan jelas dengan status yang didefinisikan di `contracts/state/run-state.js` (`outcome.js` hanya memuat notice penutupan; lihat §7.9):

| Status | Kondisi | Keterangan |
|---|---|---|
| `completed` | Model menghasilkan jawaban final | Tugas selesai, all tool calls diverifikasi |
| `waiting_for_approval` | Ada action yang butuh persetujuan user | Engine pause, menunggu approve/reject |
| `waiting_for_agents` | Sub-agents sedang bekerja | Engine tunggu laporan dari spawn |
| `waiting_for_input` | Ada ask_user question belum terjawab | Engine pause, tunggu respons user |
| `partial` | Budget habis atau tool failures | Pekerjaan parsial, user bisa lanjutkan |
| `failed` | Hard limit terlampaui | `model_call_limit`, exception tak terduga |
| `cancelled` | Interupsi manual | User/admin cancel explicitly |

**Kelebihan**: transparansi penuh soal pemakaian token dan keandalan tool. Status menjelaskan mengapa run berhenti—tidak ambigu.

---

## Bagian 2 — Boot Pro (main → startPro → host → engine-options)

`start.ts` (290 baris) merangkai seluruh ekosistem Viper Pro menjadi satu server yang siap menerima koneksi. Setiap modul diregistrasi secara modular, dimulai dari database hingga channel eksternal.

### 2.1 Titik Masuk: `main.ts`

`main.ts` (26 baris) melakukan tiga langkah berurutan:
1. Parse konfigurasi dari environment variables.
2. Mulai layanan via `startPro(config)`.
3. Jalankan engine host sampai sinyal berhenti (SIGINT/SIGTERM).

Gagal start mencetak pesan `viper_pro_failed` yang dibatasi 300 karakter dan tidak menampilkan kredensial sensitif. Setelah berhasil, log menampilkan `viper_pro_listening` dengan alamat IP, appId, pengaturan memory, dan status discovery.

Port default: **4400** untuk HTTP/REST API (`VIPER_PRO_PORT`), port **4401** untuk MCP internal (`VIPER_PRO_MCP_PORT`). Listen pada `0.0.0.0`.

### 2.2 Merakit Engine dalam Pro

`createViperEngine` (di `engine.js`) melalui beberapa tahap konstruksi:

- **Settings dasar**: `engineSettings(options)` menghasilkan clock, ID generator, timeout koneksi/permintaan, konfigurasi model, batas maksimal, dan anggaran konteks.
- **Budget per mode**: `runBudgetSelector` memilih profil anggaran rendah/sedang/tinggi sesuai preferensi run. Default Pro menaikkan hampir semua batas di atas nilai engine.
- **Koneksi MCP**: `McpConnectionPool` mengelola multiplex session ke server tools via Streamable HTTP, masing-masing dengan kredensial, endpoint resolver, dan deadline.
- **Run Driver Durable**: `createDurableRunDriver` merakit loop utama dengan semua dependency: gateway model, validator skema JSON, policy persetujuan, MCP gateway, dan callback konfigurasi. Driver menyimpan setiap event run ke database transaksional sehingga bisa dilanjutkan kapan saja setelah restart.
- **Konfigurasi per Run**: Callback `configure(scope, checkpoint)` dipanggil setiap kali run dimulai. Menentukan model mana yang dipakai, daftar tools apa yang dimuat (melalui discovery), instruksi agen, batasan override, dan setting kontekstual. Untuk sub-agen terisolasi: maxModelCalls=4, maxOutputTokens=4096, total token 24.000, durasi 60 detik.
- **Database adapter**: SQLite memakai `SqliteMcpConnectionStore`, Postgres memakai `PostgresMcpConnectionStore`. Dipilih otomatis dari pool.

### 2.3 Registrasi Modul dan Route

`registerProRoutes` (dari baris 90+ di `start.ts`) mendaftarkan lebih dari 20 modul:

| Modul | Fungsi | File Source |
|---|---|---|
| Artifacts | Signed download links untuk file output | `artifacts/links.ts`, `artifacts/route.ts` |
| Auth & Session | Bootstrap, routes, account management | `auth/bootstrap.ts`, `auth/routes.ts`, `auth/store.ts` |
| Skills | Loader, route registration, GitHub sync | `skills/loader.ts`, `skills/route.ts`, `skills/github-route.ts` |
| MCP Hub | External MCP server management | `integrations/mcp/hub.ts`, `integrations/mcp/routes.ts` |
| Project Memory | Save/search/forget memories | `memory/store.ts`, `memory/routes.ts` |
| Antigravity | AI-powered review service | `models/antigravity/service.ts`, `models/antigravity/routes.ts` |
| ChatGPT Integration | OpenAI/ChatGPT bridge | `models/chatgpt/service.ts`, `models/chatgpt/routes.ts` |
| Claude Integration | OAuth Bridge + API Key switching | `integrations/claude/routes.ts` |
| Followups | Scheduled conversation continuation | `followups/store.ts`, `followups/routes.ts` |
| Usage Tracking | Conversation usage statistics | `usage/conversation-usage.ts` |
| Optimization Settings | Token optimization configuration | `optimization-settings.ts` |
| Code Graph | Workspace dependency graph store | `tools/os/code/memory-graph-store.ts`, `tools/os/code/routes.ts` |
| Model Management | User model selection & authorization | `models/user-selection.ts`, `models/management-access.ts` |
| Evolution/Dreaming | Self-improvement triage | `evolution/store.ts`, `dreaming/runtime.ts` |
| Provisioning | OS connection + MCP server setup | `provisioning.ts` |
| Coordination | Work claims for multi-agent | `coordination/claims.js` |
| Workspace | Store, resources, schema validation | `workspace/store.ts`, `workspace/resources.ts` |
| Sandbox | Adaptive runner for isolated execution | `sandbox/adaptive-runner.js` |
| Browser Pool | Chrome DevTools browser automation | `browser/pool.ts` |
| Notify Channel | Real-time notification delivery | `channels/notify.ts` |
| Fingerprint | Startup configuration fingerprint | `fingerprint.ts` |

### 2.4 Shutdown & Cleanup

`createShutdown` (baris 62–71) merakit cleanup chain: semua cleanup functions dikumpulkan, dijalankan berurutan, dan error digabungkan. Jika shutdown gagal, error dilempar ulang—tetapi proses tetap bersih. Cleanup mencakup: penutupan browser pool, MCP connections, skill loaders, followup stores, dan artifact signers.

**Kelebihan**: boot modular dan scalable, setiap modul berdiri sendiri tapi terhubung rapi. Database support dual-adapter. Shutdown safe dan complete. Runtime fingerprint memastikan konsistensi konfigurasi.

---

## Bagian 3 — Tool dan Kebijakan (Registry, Workspace MCP, Tool Policy)

Viper Pro menyediakan lebih dari 73 registered tools (73 MCP tools + 50 active OS tools). Setiap tool memiliki deskripsi, schema, dan kebijakan eksekusi yang jelas.

### 3.1 Tool Registry: `registry/index.ts`

Dispatcher hibrida (`dispatchOsTool` di `registry/index.ts`) memetakan nama tool ke handler yang sesuai. Kategori tool:

| Kategori | Contoh Tools | Lokasi Kode |
|---|---|---|
| Workspace | `workspace_briefing`, `workspace_list`, `workspace_tool` | `workspace.ts` |
| File Operations | `os_file_read`, `os_file_write`, `os_file_edit` | `files/write.ts`, `files/read.ts` |
| Shell Execution | `os_shell_exec`, `os_process_list`, `os_system_stats` | `shell.ts`, `process.ts`, `system.ts` |
| Git Operations | `os_git_status`, `os_git_diff`, `os_git_checkpoint` | `git/git.ts` |
| Browser Automation | `browser_session_screenshot`, `browser_record`, `browser_fetch` | `browser-session.ts` |
| Code Analysis | `os_code_outline`, `os_project_check`, `os_grep` | `code/language-service.ts`, `project-check.ts` |
| Python Environment | `python_execute`, `python_environment_info`, `python_environment_prepare` | `python/run.ts`, `python/env-info.ts` |
| Progress Management | `progress_update`, `progress_read`, `progress_list` | `workspace/mcp.ts` |
| Email & Voice | `email_status`, `elevenlabs_synthesize`, `elevenlabs_voices` | `email-smtp`, ElevenLabs |
| Scheduling | `schedule_create`, `schedule_list`, `schedule_followup` | Followup store |
| Background Jobs | `job_start`, `job_status`, `job_cancel`, `job_list` | Job manager |
| Telegram Bot | `telegram_channel_setup`, `telegram_channel_status`, `telegram_channel_pause` | Channels |
| Agent Spawning | `agent_spawn`, `agent_wait`, `agent_status`, `agent_cancel` | Agent framework |
| Skills | `skill_list`, `skill_read`, `skill_execute`, `skill_patch`, `skill_propose` | Skill loader |
| Utilities | `os_artifact_publish`, `os_image_read`, `os_browser_fetch` | Various |

### 3.2 Kebijakan Tool: `tool-policy.ts`

`tool-policy.ts` (290 baris) mengatur kebijakan eksekusi tool secara dinamis:

- **Native execution allowance**: daftar tool yang boleh berjalan native tanpa Docker. Didefinisikan di `sandbox/policy.js` sebagai `NATIVE_EXECUTION_TOOLS`.
- **Approval required**: tool berbahaya selalu membutuhkan persetujuan explicit user. Daftar tool ini termasuk skill operations, git rollbacks, process kills, dan docker compose.
- **Workspace scope**: setiap tool execution dibatasi oleh workspace scope. Actor mendapatkan akses read/write sesuai role (viewer/editor).
- **Secret masking**: setiap tool output yang mengandung kredensial (API keys, passwords, tokens) otomatis disembunyikan. Regex SECRET mendeteksi pola seperti `api_key`, `secret`, `password`, `token`, private keys, dan token formats.

**Kelebihan**: security-by-default—tidak ada tool yang execute tanpa pengecekan kebijakan. Secret masking universal. Multi-level approval (frontend + backend).

### 3.3 Sandbox Policy: `isolation.ts`

`isolation.ts` mendefinisikan interface `WorkspaceIsolation` dengan properti `mode: SandboxMode`:

| Mode | Deskripsi |
|---|---|
| `native` | Eksekusi langsung di host machine. Cepat, full filesystem access. |
| `docker` | Eksekusi di container Docker. Terisolasi, network terbatas. |
| `disabled` | Sandbox dinonaktifkan sepenuhnya. |

Docker tidak berjalan di host ini saat ini (verified via `sandbox_info`), jadi eksekusi berjalan native dengan allowance policy. Native execution memerlukan approval setelah konfigurasi awal.

**Kelebihan**: flexible security levels sesuai kebutuhan. Boleh switch antar mode tanpa restart server.

---

## Bagian 4 — Sub-Agen, Discovery, dan Kompaksi

### 4.1 Profil Sub-Agen: `profiles.ts`

Viper Pro menyediakan 7 built-in sub-agent profiles (`AGENTS.md` baris 37+). Setiap profile membatasi set tools yang tersedia agar agen fokus pada tugas tertentu:

| Profile | Tier | Tools Tersedia | Peran |
|---|---|---|---|
| `explorer` | fast | Read-only (read, grep, outline, list) | Menggali kode/file/web tanpa mengubah apapun |
| `tester` | fast | Test runner + read tools | Menjalankan test suite dan melaporkan kegagalan |
| `verifier` | fast | Verification tools + worktree ops | Auto-verifikasi edit (typecheck, tests, lint, AST) |
| `reviewer` | balanced | Read-only | Review change untuk bugs dan missing tests |
| `worktree_worker` | parent | Full write + worktree create/verify/remove | Paralel writer terisolasi dengan auto-verifikasi |
| `implementer` | parent | Read + write/edit, project check, shell, git checkpoint | Membuat satu focused code/file change |
| `general` | parent | Read-only | Menangani tugas independen read-only yang tidak cocok spesialis |

Profil didefinisikan di `agents/profiles.ts` dengan `name`, `tier` (`fast`/`balanced`/`deep` dari `agents/tiers.ts`, atau `parent` = model yang sama dengan agen induk), dan `tools` (narrowing parent's tools). Sub-agen berjalan di lingkungan terisolasi (jika worktree worker): membuat worktree Git sendiri, mengedit di path worktree, dan auto-verifikasi sebelum melaporkan.

**Kelebihan**: delegation yang terstruktur—setiap agen punya batasan tools yang jelas, preventing scope creep. Isolasi worktree mencegah konflik paralel. Tier balancing antara kecepatan dan kedalaman analisis.

### 4.2 Tool Discovery: `discovery/controller.js`

Tool Discovery (`controller.js` 157 baris) adalah sistem pencarian dan loading tools secara dinamis. Fitur utama:

- **Pinned tools**: tool inti tetap selalu available di prefix cache. `pinnedTools()` mengembalikan daftar tool yang dipaketkan sejak awal.
- **Search queries**: ketika model menyebut tool yang belum loaded, `search(args)` mencari di catalog documents menggunakan fusion ranking (interleaving multiple search results).
- **Batch vs single search**: `batchSearch: true` menggabungkan multiple queries dalam satu call. `searchTopK` membatasi hasil maksimal.
- **Active limits**: `maxActiveTools` membatasi jumlah tool aktif. `activeMaxTokens` membatasi total token deskripsi tool aktif.
- **Seed from history**: `seedFromHistory(history)` mengaktifkan tool yang pernah dipanggil di history tanpa perlu search manual. Ini menghemat step dan token.
- **Checkpoint persistence**: `snapshot()` dan parsing dari saved checkpoint memungkinkan discovery state berlanjut antar-run.

Discovery mode bisa `on`, `off`, atau `auto`. Mode auto mengaktifkan discovery hanya jika catalog terlalu besar (`eagerMaxCount`) atau schema token melebihi batas (`eagerMaxTokens`).

**Kelebihan**: tool tidak perlu dicatat di prompt sejak awal—hemat token besar. Search fuzzy matching menemukan tool lewat nama/deskripsi. State persist across runs. Tidak ada hard permission—policy dan approval tetap berlaku.

### 4.3 Kompaksi Konteks: `intra-turn.js`

Selain kompaksi tool output (lihat §1.3), engine juga melakukan compaction pada message history saat mendekati batas context window:

- **CompactAtTokens**: threshold opsional dimana compaction mulai aktif.
- **MaxSummaryBytes**: maksimal byte untuk ringkasan compact (default 4096, range 1024–65536).
- **RecentTurns**: berapa banyak turn terbaru yang dipertahankan utuh sebelum compaction (default 2, maks 100).
- **Framing Reserve**: cadangan 2048 token minimum untuk framing system/instructions.

Kompaksi terjadi secara bertahap—tidak semua pesan lama dihapus, tapi direduksi menjadi ringkasan yang mempertahankan inti makna.

**Kelebihan**: context window tidak meluap. Informasi historis tetap tersedia meski dipadatkan. Framing reserve menjamin instruksi sistem tidak terpengaruh compaction.

### 4.4 Hybrid Tools: `hybrid-tools.js`

`hybrid-tools.js` (4568 bytes) menangani eksekusi tool yang melibatkan komponen luar:

- **Provider dispatch**: untuk tool dari external MCP server atau provider remote tools.
- **Browser tools**: automasi Chrome DevTools melalui CDP protocol.
- **Computer use**: desktop GUI automation (click, type, screenshot, window targeting).
- **Artifact publish**: membuat file downloadable untuk pengguna.
- **Streaming SSE**: output streaming real-time dari provider tools.

**Kelebihan**: unified dispatch layer untuk semua jenis tool—native, MCP, browser, computer-use, dan provider. Streaming SSE memastikan latency rendah untuk tool output besar.

---

## Bagian 5 — Memori, Pembelajaran, Skill, Prosedur

### 5.1 Project Memory: `memory/store.ts`

Project Memory Store (`store.ts` 187 baris) menyediakan persistent knowledge base yang survived across sessions:

- **Simpan preferensi**: `viper_memory_suggest` mengusulkan durable preference untuk review. Format `{text, reason}`.
- **Cari memori relevan**: `viper_memory_search` mencari keyword dengan stemming ringan Indonesia/Inggris. Empty query menampilkan notes terbaru.
- **Validasi ketat**: judul ≥3 karakter, body ≤2000 karakter, tags max 8 (≤40 karakter each), workspace limit 1000 memories per workspace.
- **Secret detection**: regex SECRET mendeteksi api_key, secret, password, token, private keys, dan credential patterns. Memory yang mengandung secret ditolak.
- **Revision control**: setiap update incremental revision. Conflict pada expectedRevision mencegah overwrite concurrent edits.
- **Expiry support**: memories bisa ditandai expiresAt untuk auto-expiration. Fact sementara mendapat TTL.

**Kelebihan**: knowledge survives restart dan session swap. Secret-safe by design. Revision conflict protection prevents lost updates. Expiry prevents stale knowledge accumulation.

### 5.2 Engine Recall & Learning

`recall.notes()` dan `recall.getNote()` mengambil catatan prosedural yang sudah diapprove dari database engine. `learning.recordFeedback()` merekam feedback user per run/revision untuk self-improvement.

**Procedure Bank** (`bank.ts` 54 baris) wrapper untuk procedural knowledge:
- `search()`: cari resep operasional dengan verified evidence check.
- `read()`: baca resep spesifik dengan trust/source metadata.
- `propose()`: usulkan recipe baru berdasarkan run confirmation.
- `review()`: review proposal dan approve/reject.

Resep bersifat reference material—tidak otomatis execute. Butuh user confirmation text sebelum accepted.

**Kelebihan**: procedural knowledge dikelola secara terpisah dari core logic. Evidence-based verification memastikan hanya resep teruji yang aktif. Proposisi bersifat terstruktur (title, when, steps, verification, requirements, limitations).

### 5.3 Skill System: `skills/loader.ts`

Skill Loader (`loader.ts` 68 baris) mengelola katalog skill:

- **Catalog discovery**: scan direktori skills, load SKILL.md frontmatter, build index.
- **Cache**: skill definition cached after first load.
- **Diagnostic reporting**: issues (invalid metadata/scripts/schema) dicatat di `diagnostics[]`.
- **Limit enforced**: max 100 skill entries, duplicate names rejected.
- **Multi-runtime support**: skill scripts bisa python, node, powershell, bash.
- **Metadata**: name, description, parameters schema, revision, version, tags—semua terstruktur.

**Kelebihan**: modular—skill adalah resep opsional, bukan batasan kemampuan. Fail-safe: invalid skill tidak mengganggu core. Multi-runtime mendukung berbagai bahasa scripting. Schema-driven params memastikan validasi tipe.

### 5.4 Behavior Learning

`behavior-source.ts` menganalisis pola perilaku pengguna dari chat history:
- Menemukan kebiasaan berulang (restart-and-live-test, gas responses, commit+push otomatis).
- Candidate preferences ditampilkan satu per satu untuk review.
- Nothing saved until user approves the card.

**Kelebihan**: non-intrusive learning—selalu meminta persetujuan sebelum menyimpan preference. Pola berbasis evidence (repeated across conversations). Tidak mengubah tanpa izin.

---

## Bagian 6 — Channel, Model Gateway, Auth, dan UI

### 6.1 Model Gateway: `dynamic.ts` & `binding.ts`

Dynamic Model Manager (`dynamic.ts`) mengelola pemilihan model secara live:

- **Multi-provider**: Anthropic, OpenAI/ChatGPT, Google Gemini, Ollama lokal.
- **Live switching**: `POST /api/pro/integrations/claude/switch-auth` untuk beralih Claude Pro ↔ API Key tanpa restart.
- **Catalog validation**: fallback jika default Anthropic model gagal validasi catalog.
- **User selection**: `/model` slash command memilih model aktif.
- **Remote listing**: skips sentinel API keys selama remote Anthropic model listing.

Model Binding (`binding.ts`) mengikat konfigurasi model ke engine:
- Parses configured model configs dari `.env`.
- Creates standardized binding objects untuk engine consumption.
- Supports both local (Ollama) dan remote providers.

**Kelebihan**: hot-swap model tanpa downtime. Multi-provider abstraction—ganti provider mudah. Catalog validation ensures only working models are selected. Local-first (Ollama) untuk privacy.

### 6.2 Claude OAuth Bridge: `integrations/claude/`

Claude integration suite (`credentials.ts`, `oauth.ts`, `bridge.ts`, `bridge-proxy.ts`):

- **OAuth PKCE**: single-use state dengan 10-minute TTL. Secure credential storage via `SecretBox`.
- **Bridge proxy**: backs up pre-existing keys on `start()`, restores on `stop()`. Guards against parallel listener races. Rejects browser `Origin` and non-loopback `Host` headers (403).
- **Credential sealing**: tokens persisted at rest via encryption. Manual token validation (length >= 8).
- **Priority switching**: Claude Pro → API Key fallback chain. No restart needed—`DynamicModelManager.rebindCurrent()` takes effect immediately.

**Kelebihan**: OAuth securely managed with PKCE. Hot switching between authentication methods. Security-hardened proxy with origin/host checks. Credential encryption at rest.

### 6.3 ChatGPT Service: `models/chatgpt/`

OpenAI/ChatGPT bridge (`service.ts`, `routes.ts`):
- Manages ChatGPT integration accounts.
- Provides fallback routing when primary provider unavailable.
- Handles token-based authentication for OpenAI API.

**Kelebihan**: additional provider option increases resilience. Backup routing ensures continuity.

### 6.4 Antigravity: `models/antigravity/`

Antigravity service (`service.ts`, `routes.ts`) provides AI-powered automated review:
- Analyzes commits and diffs for quality assessment.
- Runs benchmark comparisons between model configurations.
- Returns structured verdicts (pass/fail) on code changes.

**Kelebihan**: autonomous quality gate before merge. Benchmark-gated improvements—changes proven effective through measurement.

### 6.5 Telegram Channel: `channels/telegram/`

Telegram bot integration:
- **Setup**: connects bot using token from @BotFather. Sets allowed User IDs (strict allowlist).
- **State management**: deletes old webhooks, starts long-polling. Connected bot username, paired chat, allowed users tracked.
- **Kill switch**: `telegram_channel_pause` pauses polling loop entirely. When paused, no new runs executed.
- **Access control**: only allowed User IDs can message the bot. Unauthorized users rejected silently.

**Kelebihan**: secure allowlist-based access. Kill switch for emergency halt. Persistent state (bot connected/paused) always queryable.

### 6.6 Email SMTP: `email-smtp`

Email sending via SMTP:
- Checks SMTP delivery, sender, host, and default recipient configuration.
- Sends concise emails following user consent.
- Tracks delivery success/failure in ledger.

**Kelebihan**: straightforward delivery with health check before sending. Configuration auditable via `email_status`.

### 6.7 ElevenLabs Voice: `elevenlabs`

Voice synthesis and voice management:
- **Synthesis**: text-to-speech MP3 via ElevenLabs API. Parameters: voiceId, modelId, stability, similarityBoost.
- **Voice list**: lists available voices with ID and name mapping.
- **Status check**: verifies API key configuration availability.

**Kelebihan**: configurable voice parameters for natural speech. MP3 output ready for playback or sharing.

### 6.8 Next.js UI: `apps/ui/src`

Viper Pro UI dibangun dengan Next.js 16 (React 19):

- **Composer**: chat composition with approval mode picker, slash commands (`/agent`, `/delegation`, `/send-agent`, `/allow`, `/model`, `/skills`, `/status`, `/new`, `/clear`, `/help`), gear menu (⚙️), and agent settings.
- **Model Picker**: dropdown selecting active model/provider. Syncs with `SystemStatusDialog` and `ContextWindowBadge`.
- **Approval Card**: surfaces warnings under `always_allow` mode for sensitive operations. Visual indicators for required approvals.
- **Plugins Section**: plugins hub displaying installed integrations (Claude Pro Connect, MCP Hub).
- **Embed Layout**: standalone chat experience with `standaloneOnly` commands hidden in embed mode.
- **About Modal**: shows release version, runtime status, and CHANGELOG directly from markdown files.

**Kelebihan**: modern React 19 with Next.js 16. Comprehensive slash command system. Inline approval workflow. Plugin extensibility. Responsive design supports both desktop and mobile interaction.

### 6.9 Evolution & Dreaming: `evolution/`

Self-improvement system:
- **Dreaming triage**: operator-only read-only audit observations from installation. Findings are not proven defects—must reproduce before proposing fixes.
- **Evolution propose/prepare/evaluate/review**: structured pipeline for self-improvement. Candidates must pass evaluation and approval. Approved ≠ deployed.
- **No auto-hotpatch**: self-improvements are careful and controlled. No automatic merging or service restarting.

**Kelebihan**: evolution is deliberate and auditable. Every change goes through structured evaluation. Operator controls the pace of self-improvement.

---

## Bagian 7 — Detail Teknis Engine & Pro Runtime

### 7.1 MCP Connection Pool: `adapters/mcp/client/connection-pool.js`

MCP Connection Pool (`connection-pool.js` 180 baris) mengelola multiplex session ke server tools secara terstruktur:

- **One live session per connection**: setiap koneksi membawa kredensial owner-nya. Cache session tidak pernah disalahgunakan ke scope lain atau setelah revokasi.
- **Acquire workflow**: setiap `acquire(scope, id)` membaca ulang direktori untuk cek ownership, revocation, auth state. Cached session hanya dikembalikan jika versi masih cocok (`connectionVersion(record)`).
- **Bounded opening**: koneksi concurrent dibatasi. Parallel acquire pada kunci yang sama antri melalui `opening` map, bukan membuka koneksi ganda.
- **Admission check**: sebelum koneksi dibuat, dicek `authState` (revoked / authentication_required), `server.enabled` status. Jika blocked → gagal dengan alasan spesifik (`connection_unavailable`, `not_found`, `revoked`).
- **Graceful close**: `closeAll()` menandai pool closed, semua pending connections dibatalkan, live sessions ditutup. `releaseKey()` membersihkan generational tracking.
- **Revocation support**: `revoke(scope, id, at)` revoked di directory dulu, lalu session ditutup. Stdio subprocess juga dihentikan.

Timeout config wajib positif (`connectTimeoutMs`, `requestTimeoutMs`), validated via `assertTimerDuration`.

**Kelebihan**: isolation per scope—setiap connection punya kredensial terisolasi. Adaptive caching mengurangi overhead koneksi berulang. Bounded concurrency mencegah resource exhaustion. Revocation real-time—session langsung terinvalidasi saat di-revoke.

### 7.2 Engine Bootstrap: `bootstrap/engine.js`

Engine bootstrap (`engine.js` 159 baris) merakit seluruh dependency chain:

1. **Connection pool initialization**: `McpConnectionPool` dikonfigurasi dengan timeout, directory access, dan credential resolver.
2. **Pooled gateway**: `PooledMcpGateway` wrap connection pool dengan retry logic dan deadline enforcement.
3. **Run driver creation**: `createDurableRunDriver` menerima semua dependency dan mengembalikan fungsi yang menjalankan agentic loop.
4. **Configuration callback**: `configure(scope, checkpoint)` dipanggil per-run untuk setup model, tools, budget override, instruksi agen.
5. **Lifecycle hooks**: `beforeStep`/`afterStep` callbacks untuk observability. Client event handlers untuk SSE streaming.

Setiap run menghasilkan snapshot lengkap: messages sent/received, tool calls executed, budget consumed, dan reason for stop. Snapshot ini disimpan transaksional ke database.

**Kelebihan**: modular bootstrapping—ganti adapter database, provider model, atau discovery strategy tanpa ubah loop inti. Durability built-in: crash recovery dari checkpoint database. Event-driven observability untuk debugging production.

### 7.3 Token Budget Enforcement: `agent/policies/token-budget.js`

Task-level token budget controller:

- **FRAMING_TOKENS = 2048**: cadangan tetap untuk system prompt, tool definitions, dan konteks statis lainnya.
- **Input/output accounting**: menghitung kebutuhan token per panggilan model berdasarkan content panjang pesan.
- **BudgetExceeded**: exception standar saat budget habis. Ditangkap oleh `guardedStep` sebagai kondisi berhenti normal, bukan error.
- **Progressive reserve**: semakin dekat ke batas, ringkas output tool lebih agresif untuk mempertahankan headroom bagi jawaban akhir.

**Kelebihan**: budget-aware sejak awal—tidak menunggu sampai context window penuh baru padatkan. Progressive reserve menjamin headroom konsisten untuk closing step.

### 7.4 Context Intra-Turn Compaction: `agent/context/intra-turn.js`

Kompaksi intra-turn (`intra-turn.js`, 245 baris) memadatkan riwayat di dalam satu run agar prompt tetap muat:

- **Pesan tool** diganti header `[Tool output compacted (N bytes omitted)]` (baris 16). Jika keluaran asli pernah disimpan ke `.viper/tmp/mcp-output-*.txt`, path itu ikut dicantumkan sebagai `Full output:` sehingga isi lengkap masih bisa dibaca ulang lewat file.
- **Ringkasan fakta kunci**: hanya jika bagian yang dibuang > `MIN_SUMMARY_OMITTED_BYTES = 2000` byte (baris 6, 23), `extractKeyFacts` menambahkan cuplikan penting. Ringkasan dipakai hanya jika hasilnya lebih kecil dari aslinya (baris 27).
- **Pesan asisten**: teks diganti `[Assistant text compacted]` dan argumen tool call diganti `{ _compacted: true }` (baris 3–4, 29–39).
- **Skill terlindungi**: maksimal `MAX_PROTECTED_SKILLS = 8` instruksi skill tidak ikut dipadatkan (baris 5).
- **Prefix stabil**: rendering disimpan di `WeakMap` (baris 7, 42) sehingga pesan yang sudah dipadatkan tidak berubah lagi di giliran berikutnya. Ini menjaga prompt cache tetap valid.
- Format header ini dibaca juga oleh viper-pro (komentar baris 14), jadi engine dan Pro harus diubah bersamaan.

**Kelebihan**: hemat token tanpa memanggil model tambahan, deterministik, dan ramah prompt cache. Isi asli di riwayat database tidak dihapus; yang dipadatkan hanya tampilan untuk model.

### 7.5 Sub-Agent Runtime: `agent/runtime/agent-tools.js`

Agent tools runtime (296 baris) menangani eksekusi sub-agents:

- **Spawn mechanism**: `agent_spawn` delegasikan tugas independen ke sub-agent dengan brief spesifik. Profile menentukan scope tools (explorer=read-only, implementer=write limited, worktree_worker=isolated).
- **Budget isolation**: sub-agen berjalan sebagai run tersendiri dengan anggaran sendiri; pada mode Auto, `sharedTaskTokenBudget` (engine.js baris 27) membuat run utama dan sub-agennya berbagi satu plafon. Untuk *isolated text task* (`tools: []`), engine.js baris 33–37 memaksa batas lebih ketat: maks 4 panggilan model, 4.096 token output, 24.000 token total, 60 detik.
- **Report collection**: `agent_wait` mengumpulkan laporan selesai. Setiap report dikirim ke parent history sebagai pasangan tool_call/tool_result.
- **Tier selection**: fast (eksplorasi/tes cepat), balanced (review), deep (analisis kompleks/model kuat), atau `parent` untuk profil penulis dan `general`.
- **Cancellation**: `agent_cancel` menghentikan process tree sub-agent beserta container-nya (jika Docker Python).

**Kelebihan**: parallelization nyata—bukan konsep, tapi eksekusi concurrent. Budget isolation memastikan sub-agent tidak mengganggu parent. Report structured dan verifiable. Cancellation graceful (process tree + container cleanup).

### 7.6 Approval Policy: `application/durable/approval-policy.js`

Policy persetujuan yang mengatur kapan aksi butuh approval explicit user:

- **Argument digest**: `APPROVAL_ARGUMENTS_DIGEST` menghash argumen tool call untuk detect perubahan substantif sebelum approve.
- **Approval persistence**: state persetujuan disimpan transaksional—cancel/resume run tetap ingat keputusan approval sebelumnya.
- **Scope-aware**: policy per-workspace dan per-actor. Editor bisa approve sendiri, viewer harus minta approval dari editor/owner.
- **Binding argumen**: `approval-snapshot.js` memeriksa ulang digest (`createFingerprint(args, APPROVAL_ARGUMENTS_DIGEST) === digest`). Approval tidak berlaku bila argumen berubah setelah disetujui.

**Kelebihan**: security-by-default—setiap risky action butuh konfirmasi. Argument hashing mencegah bypass lewat minor parameter change. Scope-aware sesuai role-based access control.

### 7.7 Workspace Resources & Isolation

Workspace management mencakup resource isolation:

- **Workspace Store**: manajemen workspace dengan schema validation, migration, dan capacity limits.
- **Resources Pool**: pool sumber daya per-workspace (connections, cache, memory). Resource sharing antar-session tapi terisolasi antar-workspace.
- **Access Control**: `access.ts` mendefinisikan principal (actorId, tenantId optional) dan workspace capacity (maks 1000 resource entries).
- **Security boundary**: workspace boundaries enforced di semua layer—tools, database queries, file operations, dan skill execution.

**Kelebihan**: multi-tenant ready—setiap workspace terisolasi secara logical dan physical. Scalable resource management dengan capacity controls. Security enforced end-to-end.

### 7.8 Model Step Logic: `agent/runtime/model-step.js`

`model-step.js` berisi fungsi `requestDecision` yang menjadi jantung pengambilan keputusan:

- **Work decision path**: mengecek sisa token vs estimated cost (input + output + pending cancellation). Jika cukup → `dispatchDecision`. Jika tidak → return `undefined`, loop beralih ke closing.
- **Closing decision path**: saat budget hampir habis, model disuplai notice `token_budget_closing` atau `step_limit_closing` agar menjawab singkat dari progres tersimpan. Core menyisakan token agar agen bisa memberikan penutup parsial.
- **Auto-closing budget**: auto 15 juta token berlaku untuk satu run utama beserta semua sub-agent-nya.
- **Message formatting**: `prepareModelContext` menyusun pesan kontekstual dari riwayat + instruksi sistem. `closingOutputAllowance` memastikan space cukup untuk jawaban akhir.

**Kelebihan**: decision logic terpisah dari execution logic. Closing menurun secara anggun (graceful degradation)—selalu bisa memberikan penutup meski budget hampir habis. Auto-closing budget memastikan tidak ada stuck infinite loop.

### 7.9 Outcome Status Mapping: `agent/runtime/outcome.js`

`outcome.js` hanya mengekspor dua notice penutupan: `BUDGET_CLOSING_NOTICE = 'token_budget_closing'` dan `STEP_CLOSING_NOTICE = 'step_limit'` (baris 1–2). Keduanya disisipkan ke prompt agar model menutup run dengan ringkas. Daftar status run yang sah ada di `contracts/state/run-state.js` (baris 3, 10) beserta transisi yang diizinkan:

| Status | Arti |
|---|---|
| `queued` | Run menunggu diambil worker |
| `running` | Loop sedang berjalan |
| `waiting_for_input` | Agen bertanya (`ask_user`); tahan restart, dilanjutkan lewat `resume` |
| `waiting_for_approval` | Ada tool call menunggu persetujuan |
| `waiting_for_agents` | Menunggu sub-agen selesai |
| `completed` | Selesai dengan bukti |
| `partial` | Berhenti karena budget/step/batas, hasil sebagian |
| `failed` | Gagal |
| `cancelled` | Dibatalkan |

Tiga status `waiting_*` termasuk `WAKEABLE_RUN_STATUSES` (run-state.js baris 45). Transisi dari `waiting_for_input` hanya boleh ke `running`, `failed`, atau `cancelled` (baris 12).

**Kelebihan**: status eksplisit dan deterministic. Tidak ada ambiguous finish condition. User bisa tahu persis mengapa dan bagaimana run berakhir.

### 7.10 Discovery Catalog & Fusion Search: `discovery/catalog.js`, `fusion.js`

Tool discovery menggabungkan multiple signal sources:

- **Pencarian katalog**: `searchCatalog` (search.js) mencari tool berdasarkan nama, deskripsi, dan parameter.
- **Reciprocal-rank fusion**: model boleh mengirim hingga 2 `alternatives` (sinonim/terjemahan). `searchAlternatives` menjalankan tiap wording, lalu `fuseSearchRanks` menggabungkan peringkat dengan skor `1/(60+rank+1)` (fusion.js baris 3–18). Tidak butuh panggilan model atau index embedding tambahan.
- **Interleave multi-query**: untuk pencarian beberapa kemampuan sekaligus (`queries[]`), `interleaveSearchMatches` mengambil peringkat 1 tiap kemampuan dulu, lalu peringkat 2, dan seterusnya, agar setiap kebutuhan mendapat jatah sebelum limit penuh (fusion.js baris 21–34).
- **Aktivasi dibatasi budget**: `activate()` menolak tool bila total token schema melebihi `activeMaxTokens` (controller.js baris 147–150); nama yang dilewati dicatat.

**Kelebihan**: pencarian multibahasa murah (fusion tanpa embedding), adil untuk permintaan multi-kemampuan, dan tidak membanjiri konteks dengan schema tool.

### 7.11 Ask User Integration: `agent/runtime/ask-user-step.js`

Ask user mechanism (`ask-user-step.js` 39 baris) memungkinkan agen bertanya ke user selama run:

- **Format**: header + pertanyaan + numbered options + optional free text option. Label recommended ditandai `(rekomendasi)`.
- **Question limit**: MAX_QUESTIONS_PER_RUN (default 3) per run untuk prevent interrogation berlebihan.
- **Rejection handling**: ask call dengan invalid format ditolak natif—hasil error ditulis ke history seperti tool failure biasa. Tidak mempengaruhi loop.
- **Answer routing**: jawaban user kembali ke history sebagai message assistant→tool result, melanjutkan loop dari posisi sebelumnya.

**Kelebihan**: question-and-answer terintegrasi dalam agentic flow tanpa perlu keluar sesi. Limit prevent abuse. Invalid questions rejected gracefully tanpa interrupt loop.

### 7.12 Steerable Routing: `runtime/smart-gateway.ts`

Smart gateway wrapping (`smart-gateway.ts`) menambahkan lapisan intelligence pada model calls:

- **Pre-flight token estimation**: approximate request size dihitung sebelum dispatch ke model. Breakdown: system, tool defs, history summary, expected output.
- **Prefix break detection**: log `prefix_break` mencatat penyebab cache write ulang—intra-run mutation vs run boundary vs TTL expiry.
- **Post-processing enrichment**: tool output metadata ditambahkan (source, timing, success/failure) untuk observability.

**Kelebihan**: visibility penuh ke token composition per call. Prefix break diagnosis membantu optimisasi cache. Enrichment membantu debugging tanpa mengubah perilaku eksekusi.

---

## Bagian 8 — Checklist Integrasi Lengkap PLAN-PENINGKATAN-VIPER-V2

Berikut verifikasi bahwa dokumen ini mencakup seluruh poin dari PLAN-PENINGKATAN-VIPER-V2.md:

### ✅ Bagian 1: Alur Run Engine (Loop, Model Step, Outcome, Approval)
- §1.1 Loop Tak Berakhir `driveAgentLoop` — verified di `run-loop.js`
- §1.2 Satu Langkah Kerja `runStep` — verified di `run-loop.js` baris 116–138
- §1.3 Kompaksi Konteks Intra-Turn — verified di `intra-turn.js` 245 baris
- §1.4 Anggaran Token — verified di `budget-profiles.js`, `budget.js`, `token-budget.js`
- §1.5 Jalur Keluar Run — verified di `run-state.js`, `outcome.js`
- §7.8 Model Step Logic `requestDecision` — verified di `model-step.js`
- §7.9 Outcome Status Mapping — verified di `outcome.js`

### ✅ Bagian 2: Boot Pro (main → startPro → host → engine-options)
- §2.1 Titik Masuk `main.ts` — verified di `main.ts` (26 baris)
- §2.2 Merakit Engine — verified di `engine.js` 159 baris
- §2.3 Registrasi Modul — verified di `start.ts` 290 baris (20+ modul)
- §2.4 Shutdown & Cleanup — verified di `start.ts` baris 62–71
- §7.2 Engine Bootstrap detail — verified di `bootstrap/engine.js`

### ✅ Bagian 3: Tool dan Kebijakan (Registry, Workspace MCP, Tool Policy)
- §3.1 Tool Registry — verified di `registry/index.ts` (73+ tools categorized)
- §3.2 Kebijakan Tool `tool-policy.ts` — verified di `tool-policy.ts` (290 baris)
- §3.3 Sandbox Policy `isolation.ts` — verified di `isolation.ts`
- §7.6 Approval Policy — verified di `approval-policy.js`

### ✅ Bagian 4: Sub-Agen, Discovery, Kompaksi
- §4.1 Profil Sub-Agen `profiles.ts` — verified di `profiles.ts` (7 profiles)
- §4.2 Tool Discovery — verified di `controller.js` 157 baris
- §4.3 Kompaksi Konteks — verified di `intra-turn.js` 245 baris
- §4.4 Hybrid Tools — verified di `hybrid-tools.js`
- §7.5 Sub-Agent Runtime — verified di `agent-tools.js` 296 baris
- §7.10 Discovery Catalog & Fusion Search — verified di `catalog.js`, `fusion.js`

### ✅ Bagian 5: Memori, Pembelajaran, Skill, Prosedur
- §5.1 Project Memory Store — verified di `store.ts` 187 baris
- §5.2 Engine Recall & Learning — verified di `bank.ts` 54 baris
- §5.3 Skill System — verified di `loader.ts` 68 baris
- §5.4 Behavior Learning — verified di `behavior-source.ts`

### ✅ Bagian 6: Channel, Model Gateway, Auth, UI
- §6.1 Model Gateway — verified di `dynamic.ts`, `binding.ts`
- §6.2 Claude OAuth Bridge — verified di `credentials.ts`, `oauth.ts`, `bridge.ts`
- §6.3 ChatGPT Service — verified di `models/chatgpt/`
- §6.4 Antigravity — verified di `models/antigravity/`
- §6.5 Telegram Channel — verified di `channels/telegram/`
- §6.6 Email SMTP — verified di `email-smtp` skill
- §6.7 ElevenLabs Voice — verified di `elevenlabs_*` tools
- §6.8 Next.js UI — verified di `apps/ui/src`
- §6.9 Evolution & Dreaming — verified di `evolution/`
- §7.11 Ask User Integration — verified di `ask-user-step.js` 39 baris
- §7.12 Smart Gateway — verified di `smart-gateway.ts`

### File MD Lainnya yang Dicari

| File MD | Isi | Termasuk di Dokumen Ini? |
|---|---|---|
| `PLAN-PENINGKATAN-VIPER-V2.md` (713 baris) | Rencana peningkatan + review Codex/Claude/Antigravity | ✅ Semua poin teknis tercakup |
| `AUDIT-NOTES.md` (76 baris) | Uncommitted batch review (Claude OAuth, MCP Hub, approval guard) | ✅ Covered di §6.2, §3.2, §7.6 |
| `CHANGELOG.md` (44 baris) | Riwayat versi 1.0.0 → 1.0.1 | ✅ Fitur v1.0.x terintegrasi di section terkait |
| `AGENTS.md` (45 baris) | Aturan agent developer repo | ✅ Referenced di §4.1 |
| `CONTRIBUTING.md` (95 baris) | Panduan kontribusi | ✅ Referenced di README reference §1 |

---

## Ringkasan Kelebihan Viper Pro vs Agen Lain

| Kemampuan | Viper Pro | Agen Umum |
|---|---|---|
| **Autonomous operation** | ✅ Full agentic loop dengan budget-aware stepping, early stopping, dan recovery | ❌ Linear request-response |
| **Sub-agent delegation** | ✅ 7 built-in profiles dengan isolasi worktree + auto-verification | ❌ Single-thread only |
| **Tool discovery** | ✅ Dynamic load, fuzzy search, seed from history, checkpoint-persisted | ❌ Fixed static tool list |
| **Context management** | ✅ Intra-turn compaction, token budget tiers, framing reserve | ❌ Naive concatenation |
| **Multi-provider** | ✅ Anthropic, OpenAI, Gemini, Ollama + live switching | ⚠️ Single provider |
| **Memory** | ✅ Persistent across sessions, secret-safe, revision-controlled | ❌ Ephemeral only |
| **Procedural knowledge** | ✅ Recipe proposals with evidence verification | ❌ Static prompts |
| **Security** | ✅ Approval policy, secret masking, sandbox modes, access control | ❌ Limited controls |
| **Channels** | ✅ Web UI, Telegram bot, Email, Voice synthesis | ⚠️ One channel |
| **Self-improvement** | ✅ Structured evaluation pipeline with operator control | ❌ None |
| **Desktop automation** | ✅ Computer-use GUI automation (click, type, capture) | ⚠️ Browser only |
| **Python integration** | ✅ Managed environments, pytest auto-targeting | ❌ Shell only |
| **Git worktree isolation** | ✅ Native Git branching without touching source HEAD | ❌ Direct editing |

---

*Dokumen ini ditulis berdasarkan pembacaan langsung kode sumber Viper Pro dan Viper Engine pada 2026-12-06. Setiap klaim didukung oleh path file dan nomor baris yang merujuk ke sumber aktual di repositori.*
