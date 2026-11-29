# Perbandingan Arsitektur & Roadmap Improvement: Viper Pro vs NousResearch/hermes-agent

Dokumen ini membandingkan secara mendalam **Viper Pro** (`/Users/pranamahendra/Github/Duluin/viper-pro`) dengan **[NousResearch/hermes-agent](https://github.com/NousResearch/hermes-agent)** (MIT License), memetakan keunggulan masing-masing, mengidentifikasi gap teknis secara spesifik terhadap modul yang sudah ada di `apps/core/src/` dan `apps/ui/src/`, serta menyusun blueprint implementasi bertahap.

---

## 1. Ringkasan Eksekutif

| Dimensi | Viper Pro | Hermes Agent (`NousResearch/hermes-agent`) |
| --- | --- | --- |
| **Filosofi Produk** | **Full-stack Self-Hosted Workspace Agent** dengan Web UI modern (Next.js 16), kontrol approval visual, auth multi-user, dan integrasi bisnis siap pakai. | **Autonomous CLI & Multi-Platform Gateway Agent** yang ringan, persistent, dan berevolusi sendiri melalui *closed learning loop*. |
| **Kekuatan Utama** | Web UI kaya fitur (Git Graph/Changes, File Browser, Terminal, Embed Widget), Auth & Encrypted Vault, OAuth Bridge (Claude Pro & Antigravity Google AI), Google Workspace, Email SMTP, 35+ skill operasional. | Efisiensi konteks via *Programmatic Tool Calling* (`execute_code`), *Autonomous `SKILL.md` Synthesis*, 20+ Messaging Adapter terpadu, Cron *No-Agent Mode* (0 token), Docker/Cloud Sandbox, & ShareGPT trajectory export. |
| **Fokus Pengembangan** | Mengadopsi mekanisme efisiensi token, *self-improving skill loop*, *unified channel gateway*, dan *resilience* ala Hermes ke dalam fondasi Web UI & engine Viper yang sudah matang. | — |

---

## 2. Matriks Perbandingan Teknis (12 Dimensi)

| # | Aspek | Kondisi Viper Pro Saat Ini | Pendekatan Hermes Agent | Gap & Peluang Improvement |
| --- | --- | --- | --- | --- |
| 1 | **Core Host & Entry Points** | `apps/core` (`viper-engine`) + `apps/ui` (Next.js 16). Manajemen service via `./viper` (`start/stop/status/restart`). | Satu core class `AIAgent` yang melayani CLI interaktif, Messaging Gateway, **ACP (Agent Client Protocol)** untuk IDE, dan API server. | Tambah **CLI interaktif** (`./viper chat`) dan **ACP server** agar Viper bisa dipakai langsung dari terminal/IDE selain browser. |
| 2 | **Tool Calling & Context Budget** | Tool calling klasik per-turn (LLM → JSON tool call → eksekusi → hasil balik ke LLM). Banyak langkah = banyak round-trip & boros token. | **Programmatic Tool Calling (`execute_code`)**: LLM menulis script Python yang memanggil banyak tool via RPC lokal dalam 1 turn. | **Prioritas P0:** Implementasi `execute_code` + RPC tool stub untuk operasi batch/pipeline agar hemat token & tahan kuota. |
| 3 | **Skills & Procedural Memory** | 35+ skill statis di `apps/core/skills/` (`SKILL.md`), plus modul `procedures/`, `learning/`, `evolution/`, `dreaming/`. | **Closed Learning Loop**: selesai mengerjakan task baru yang kompleks, agent otomatis menyintesis `SKILL.md` baru dan memperbaikinya di eksekusi berikutnya. | **Prioritas P0:** Sambungkan `learning/candidates.ts` & `evolution/` agar agent otomatis menulis/merevisi `SKILL.md` ke `.viper/skills/`. |
| 4 | **Long-Term Memory & Recall** | `apps/core/src/memory/` (`store.ts`, `search.ts`, `semantic.ts`, `briefing.ts`, `routes.ts`), plus `conversations/` dan `dreaming/`. | File Markdown terkurasi (`MEMORY.md`, `USER.md`) yang selalu terbaca + **SQLite FTS5** cross-session search + plugin memory provider (mis. Honcho). | **Prioritas P1:** Ekspos `MEMORY.md` & `USER.md` yang editable di UI (**Settings → Memory**) dan pastikan recall lintas sesi cepat via FTS5. |
| 5 | **Messaging Gateway** | Telegram terintegrasi di `apps/core/src/channels/telegram/`; Email di `channels/email/`; WhatsApp masih terpisah di `projects/viper-whatsapp/app/bd_saas_autoreply.js` (+ UI bridge `/api/integrations/whatsapp`). | **Unified Gateway** dengan 20+ adapter (Telegram, WhatsApp, Discord, Slack, Teams, Signal), DM pairing, allowlist, dan unified session routing. | **Prioritas P0:** Satukan semua kanal di bawah kontrak `ChannelAdapter` di `apps/core/src/channels/`, migrasikan WhatsApp bridge, lalu tambah Slack/Discord. |
| 6 | **Cron & Background Automation** | `apps/core/src/jobs/` (`manager.ts`, `process.ts`, `spec.ts`, `storage.ts`) + jadwal agen (`AgentSchedule`) & `followups/`. | `cronjob_manage` mendukung **No-Agent Mode** (jalankan script/cek kondisi tanpa memanggil LLM = 0 token) dan **Webhook Triggers** (mis. GitHub PR). | **Prioritas P1:** Tambah *No-Agent Script Mode* + *Webhook Triggers* untuk mengurangi konsumsi kuota harian secara drastis. |
| 7 | **Subagents & Multi-Agent** | `apps/core/src/agents/`, `multi-agent/`, `coordination/`, `worktrees/`. Sudah mendukung delegasi & isolasi worktree Git. | Spawn subagent paralel dengan context window & terminal terisolasi agar context agent utama tetap bersih. | Sudah setara/kuat; perbaiki visualisasi status, log, dan progress subagent paralel di Web UI. |
| 8 | **Execution Sandbox** | Eksekusi langsung di host lokal (`sandbox/`, `python/`, `tools/os/`) dengan mekanisme *approval card* sebelum aksi berisiko. | Mendukung lokal, **Docker, SSH, Daytona, Modal, dan Vercel Sandbox** (dengan fitur auto-hibernate saat idle). | **Prioritas P2:** Tambah backend sandbox Docker/SSH opsional untuk eksekusi kode tidak tepercaya tanpa spam approval. |
| 9 | **Model & Quota Resilience** | Multi-provider (Anthropic, OpenAI, Gemini, DeepSeek, Ollama) + **OAuth Bridge** (Claude Pro, Antigravity) + `rate-limit-tracker.ts` per model. | Model-agnostic (Nous Portal, OpenRouter, OpenAI, Anthropic, Ollama). Tidak memiliki OAuth Bridge GUI seperti Viper. | **Keunggulan Viper.** Lengkapi dengan **Auto-Fallback Chain** di `models/binding.ts` saat model utama kena `HTTP 429`. |
| 10 | **Prompt Stability & Interruptibility** | Sudah mendukung cancel run mid-flight dan approval gate. | Menekankan *prompt stability* (system prompt tidak berubah mendadak di tengah sesi agar prompt caching tetap hit). | Audit `runtime/` agar dynamic context/memory/skill injection diletakkan di user/tool message atau tail block, bukan mengubah prefix system prompt. |
| 11 | **Profile & Environment Isolation** | Single `.viper/` directory + `.env`. | Isolasi profil (`hermes -p <name>` / `HERMES_HOME`) untuk memisahkan memori, token, skill, dan DB per klien/proyek. | **Prioritas P2:** Tambah dukungan `--profile` / `VIPER_HOME` untuk memisahkan workspace kerja vs pribadi. |
| 12 | **Observability & RL/Training Export** | Log terstruktur di `.viper/logs/core.log`, usage tracker di `apps/core/src/usage/`. | Export trajectory sesi ke format **ShareGPT** untuk evaluasi kualitas agen & fine-tuning/RL open-source model. | **Prioritas P2:** Tambah exporter percakapan + tool trajectory ke JSONL (ShareGPT format) dari `conversations/`. |

---

## 3. Deep-Dive Teknis & Blueprint Implementasi

### A. Programmatic Tool Calling (`execute_code` / Tool RPC Bridge)

#### Masalah di Viper Pro Saat Ini
Saat agent diminta melakukan tugas seperti *"cek 15 file di folder X, ekstrak angka, lalu ringkas ke Google Sheet"*, setiap pembacaan file atau pemanggilan tool membutuhkan **1 round-trip penuh ke LLM**. Akibatnya:
- Context window cepat penuh oleh output intermediate mentah.
- Konsumsi token membengkak (sering memicu `HTTP 429 RESOURCE_EXHAUSTED` pada kuota terbatas seperti Antigravity / Claude Pro).
- Latensi total menjadi lambat (N × waktu inferensi LLM).

#### Desain Solusi Ala Hermes di Viper Pro
Tambahkan satu tool baru `execute_code` di `apps/core/src/tools/` yang menjalankan script Python (memanfaatkan runtime di `apps/core/src/python/`) dengan akses ke **local Unix socket / HTTP loopback RPC** yang diekspos sementara per-run oleh `apps/core/src/runtime/`:

```text
LLM (1 turn)
  └─► panggil execute_code(python_script)
        └─► Python runner (sandbox)
              ├─► rpc.call("fs.glob", ...)
              ├─► rpc.call("fs.read", ...)   [diproses di Python, tidak masuk context LLM!]
              ├─► rpc.call("sheets.append", ...)
              └─► print(json.dumps(ringkasan_final))  ──► hanya output ringkas ini yang kembali ke LLM
```

- **Keamanan:** RPC server hanya menerima token sekali pakai per-eksekusi (`X-Viper-Rpc-Token`), dan setiap kategori tool berisiko (tulis file luar workspace, kirim email, shell) tetap melewati policy check yang sama dengan tool reguler.
- **Dampak:** Menghemat hingga **60–85% token** pada workflow analisis data, inspeksi repo massal, dan automasi multi-dokumen.

---

### B. Closed Learning Loop (Autonomous `SKILL.md` Synthesis & Refinement)

#### Kondisi di Viper Pro Saat Ini
Viper sudah memiliki aset yang sangat bagus tetapi belum tersambung menjadi satu *closed loop*:
- `apps/core/skills/` (35+ skill statis berbasis `SKILL.md`)
- `apps/core/src/learning/` (`behavior.ts`, `candidates.ts`, `ledger.ts`)
- `apps/core/src/evolution/` dan `apps/core/src/dreaming/`

#### Desain Solusi Ala Hermes
1. **Skill-First Lookup:** Sebelum memulai task multi-step (>3 tool calls), planner di `runtime/` melakukan pencarian semantik/FTS terhadap judul & deskripsi `SKILL.md` di `apps/core/skills/` + `.viper/skills/`.
2. **Post-Task Reflection Hook:** Setelah run selesai (`status: "completed"`) dan menggunakan ≥ 4 tool calls atau mengalami error yang berhasil diatasi:
   - `learning/candidates.ts` mengevaluasi apakah pola langkah tersebut layak dijadikan prosedur ulang.
   - Jika layak, background job (atau fase *dreaming*) menyintesis file `.viper/skills/<slug>/SKILL.md` berisi: *Trigger/Kapan dipakai*, *Langkah eksekusi*, *Edge case / Jebakan yang sudah ditemui*, dan *Verifikasi*.
3. **Refinement & User Curation UI:**
   - Jika sebuah skill dipakai ulang lalu gagal atau menemukan cara lebih cepat, agent memperbarui `SKILL.md` tersebut (*versioned* atau dicatat di `learning/ledger.ts`).
   - Di Web UI (**Sidebar → Skills**), tampilkan tab **"Learned Skills (Draft / Auto)"** agar user bisa menyetujui, mengedit, atau menghapus skill yang dipelajari otomatis.

---

### C. Unified Channel Gateway (`apps/core/src/channels/`)

#### Masalah Saat Ini
Saat ini kanal komunikasi di Viper Pro masih terfragmentasi:
- `apps/core/src/channels/telegram/` → terhubung langsung ke core.
- `apps/core/src/channels/email/` → terhubung ke core.
- `projects/viper-whatsapp/app/bd_saas_autoreply.js` → berjalan sebagai proses terpisah di `:4789` dengan logic routing & quick-reply sendiri (`quick-reply-route.ts`), baru disambungkan ke UI lewat `/api/integrations/whatsapp`.

#### Desain Solusi Ala Hermes
Buat interface standar `ChannelAdapter` di `apps/core/src/channels/adapter.ts`:
```ts
export interface ChannelAdapter {
  readonly id: "telegram" | "whatsapp" | "slack" | "discord";
  status(): Promise<ChannelHealth>;
  start(): Promise<void>;
  stop(): Promise<void>;
  sendMessage(target: ChannelTarget, payload: OutboundMessage): Promise<void>;
  onInbound(handler: (msg: InboundMessage) => Promise<void>): void;
}
```
- **Unified Security Policy:** Satu modul `channels/policy.ts` untuk **DM Pairing Code**, **Allowlist ID/Nomor/Group**, dan **Approval Forwarding** (menggunakan pola `continue.ts` & `notify.ts` yang sudah ada).
- **Adapter Berikutnya:** Setelah Telegram dan WhatsApp memakai kontrak yang sama, menambahkan **Slack** (Socket Mode) dan **Discord** menjadi jauh lebih cepat tanpa duplikasi logic agent.

---

### D. Cron "No-Agent Mode" & Webhook Triggers (`apps/core/src/jobs/`)

#### Masalah Saat Ini
Menjalankan jadwal rutin (mis. cek status server, cek email baru, cek log error, cek pipeline) dengan langsung membangunkan agen AI setiap interval waktu akan **menghabiskan kuota token** meskipun tidak ada kejadian penting (*false wake-up*).

#### Desain Solusi Ala Hermes
Perluas skema `jobs/spec.ts` dan `AgentSchedule`:
1. **`mode: "script"` (No-Agent Mode / 0 Token):**
   - Menjalankan script Node/Python/Shell secara terjadwal oleh `jobs/manager.ts`.
   - Jika exit code `0` dan `stdout` kosong (atau tidak memenuhi kondisi `triggerWhen`), **LLM tidak dipanggil sama sekali (0 token)**.
   - Jika ada output / anomali:
     - `deliver: "direct"` → langsung kirim stdout terformat ke Telegram/WhatsApp/Email.
     - `deliver: "agent"` → baru bangunkan agent LLM dengan membawa output tersebut sebagai konteks untuk dianalisis dan ditindaklanjuti.
2. **Webhook Triggers (`/api/webhooks/jobs/:id`):**
   - Mendukung pemicu berbasis event HTTP/webhook (GitHub PR/Issue, Stripe/Xendit payment callback, form submission) dengan verifikasi secret/HMAC.

---

### E. Transparansi Memori (`MEMORY.md` / `USER.md` + FTS5 Cross-Session Recall)

#### Kondisi Saat Ini
Viper Pro sudah memiliki `apps/core/src/memory/` (`store.ts`, `search.ts`, `semantic.ts`, `briefing.ts`) dan `conversations/`. Namun secara UX, user sering tidak tahu persis *apa* yang diingat agent tentang proyek atau preferensi mereka.

#### Desain Solusi Ala Hermes
1. **Dual Curated Markdown (`MEMORY.md` & `USER.md`):**
   - `USER.md`: profil kerja user, bahasa default (ID/EN), format laporan yang disukai, timezone, akun/proyek aktif.
   - `MEMORY.md`: fakta jangka panjang per workspace (lokasi repo, port dev, konvensi arsitektur, kendala yang pernah terjadi).
   - Keduanya dapat dilihat dan diedit langsung di **Settings → Memory** pada Web UI.
2. **SQLite FTS5 Cross-Session Search:**
   - Pastikan tabel index percakapan di `memory/search.ts` & `conversations/` memakai SQLite FTS5 agar agent dapat memanggil `memory_search(query)` untuk mengambil ringkasan diskusi minggu/bulan lalu tanpa memuat seluruh log ke context.

---

### F. Ketahanan Kuota & Auto-Fallback Chain (`apps/core/src/models/`)

Karena Viper Pro mendukung banyak provider sekaligus (Anthropic OAuth/API, Antigravity OAuth, OpenAI, DeepSeek, Gemini, Ollama), Viper punya keunggulan besar yang **belum dimiliki Hermes** jika dilengkapi **Auto-Fallback Chain**:
- Di `models/binding.ts` & `rate-limit-tracker.ts`:
  - Saat model primer (mis. `antigravity/gemini-4-hydrogen-sonar`) mengembalikan `HTTP 429` atau `timeout`, catat limit pada model tersebut saja (sudah kita perbaiki agar tidak mengunci model lain), lalu **otomatis retry** menggunakan fallback list yang dikonfigurasi user (contoh: `antigravity/gemini-3.8-flash-tiered` → `anthropic/claude-sonnet-5-5` → `deepseek/deepseek-chat`).
  - Tampilkan badge kecil di chat bubble bila respons dihasilkan oleh model fallback agar tetap transparan ke user.

---

### G. Prompt Stability, Sandbox Container, Multi-Profile & Trajectory Export

1. **Prompt Caching Stability (`apps/core/src/runtime/`):**
   - Pastikan *system prompt* bersifat statis/deterministik di awal sesi (hindari menyisipkan timestamp berubah-ubah atau state dinamis di prefix system prompt) agar *prompt cache* dari Anthropic/OpenAI/Gemini selalu *hit* (hemat biaya & latensi 50–80%).
2. **Docker / SSH Sandbox (`apps/core/src/sandbox/`):**
   - Tambah opsi runner Docker container (`viper-sandbox`) untuk tugas coding/eksperimen berat sehingga agent bisa menjalankan perintah bebas di dalam container tanpa perlu meminta klik approval pada setiap langkah kecil.
3. **Multi-Profile (`VIPER_HOME` / `--profile`):**
   - Izinkan menjalankan `./viper start --profile kantor` dan `./viper start --profile pribadi` dengan direktori `.viper/profiles/<name>/` terpisah.
4. **ShareGPT Trajectory Export:**
   - Tambah tombol **Export Trajectory (JSONL)** dari riwayat percakapan (`conversations/`) untuk keperluan audit kualitas tool calling atau fine-tuning model lokal (Ollama).

---

## 4. Keunggulan Viper Pro yang Harus Dipertahankan (Jangan Regresi)

1. **Web UI Workspace Lengkap (`apps/ui`)**: File explorer, Git Changes + Git Graph collapsible, terminal terintegrasi, preview dokumen, dan approval cards yang jelas.
2. **Keamanan Multi-Actor & Onboarding**: Setup wizard, login/session management, SSO, serta penyimpanan API key terenkripsi.
3. **OAuth Bridge Langganan Personal**: Dukungan koneksi akun Claude Pro & Google Antigravity langsung dari UI.
4. **Kesiapan Operasional Lokal Indonesia**: Dukungan penuh switch bahasa **Indonesia / English** (`useI18n`), integrasi WhatsApp lokal, dan skill bisnis (`bd-pipeline-tracker`, `finance-transfer-reconciler`, dll.).

---

## 5. Roadmap Implementasi & Acceptance Criteria

| Fase | Target Modul | Deliverables Utama | Acceptance Criteria |
| --- | --- | --- | --- |
| **Fase 1: Token Efficiency & Quota Resilience** | `apps/core/src/tools/`, `python/`, `models/binding.ts` | 1. Tool `execute_code` dengan RPC stub lokal.<br>2. Auto-fallback chain saat `HTTP 429`.<br>3. Audit prefix system prompt untuk cache hit. | Task multi-file selesai dalam 1–2 turn LLM; saat model primer `429`, chat otomatis lanjut via fallback tanpa error ke user. |
| **Fase 2: Closed Learning Loop & Memory UX** | `apps/core/src/learning/`, `memory/`, `apps/ui/src/components/settings/` | 1. Auto-synthesis & refinement `SKILL.md` ke `.viper/skills/`.<br>2. UI editor `MEMORY.md` & `USER.md`.<br>3. Cross-session FTS5 recall tool. | Setelah task kompleks selesai, draft `SKILL.md` terbentuk dan muncul di UI Skills; agent bisa recall fakta sesi lama via FTS5. |
| **Fase 3: Unified Channel Gateway & Zero-LLM Cron** | `apps/core/src/channels/`, `jobs/`, `projects/viper-whatsapp/` | 1. Kontrak `ChannelAdapter` + migrasi WhatsApp ke adapter core.<br>2. Tambah adapter Slack/Discord.<br>3. Cron *No-Agent Mode* & Webhook trigger. | Telegram, WhatsApp, dan kanal baru berbagi 1 sistem pairing/allowlist; cron script berjalan 0 token saat tidak ada anomali. |
| **Fase 4: Sandbox Isolation, Profiles & Export** | `apps/core/src/sandbox/`, `scripts/service.mjs`, `conversations/` | 1. Docker sandbox runner opsional.<br>2. Dukungan `--profile <name>`.<br>3. Export trajectory ShareGPT JSONL. | Script berisiko berjalan aman di container Docker; 2 profil berjalan terisolasi; riwayat chat bisa diekspor ke JSONL. |

---

## 6. Checklist Gap Development (Viper Pro vs Hermes Agent)

### A. Sudah Selesai Diterapkan
- [x] **Per-Model Rate Limit Isolation** (`apps/core/src/models/rate-limit-tracker.ts`) — limit `HTTP 429` pada `gemini-4-hydrogen-sonar` tidak lagi ikut mengunci `gemini-3.8-flash-tiered`.
- [x] **Model Auto-Fallback Chain (Wired di DynamicModelManager)** (`apps/core/src/models/fallback-gateway.ts`, `binding.ts`, `dynamic.ts`) — `FallbackModelGateway` & `parseFallbackSpecs()` terpasang di `DynamicModelManager.instantiateBinding()` untuk failover otomatis saat `rate_limited` (`HTTP 429`).
- [x] **Unified Channel Gateway, Policy & Adapter WhatsApp** (`apps/core/src/channels/adapter.ts`, `whatsapp-adapter.ts`, `policy.ts`) — interface `ChannelAdapter`, `ChannelRegistry`, `WhatsAppChannelAdapter` (`http://127.0.0.1:4789`), dan `ChannelPolicy` (DM pairing code + allowlist).
- [x] **Closed Learning Loop — `SKILL.md` Auto-Synthesis** (`apps/core/src/learning/synthesizer.ts`) — `synthesizeSkillDrafts()` & `draftSkillMarkdown()` untuk menyintesis draft `SKILL.md` otomatis dari ledger run yang berulang + recovered pitfalls.
- [x] **Programmatic Tool Calling RPC Bridge** (`apps/core/src/python/rpc-bridge.ts`) — `startToolRpcServer()` loopback HTTP RPC terautentikasi untuk pemanggilan tool dari script Python dalam 1 turn.
- [x] **Integrasi UI WhatsApp & Konsistensi Plugin** (`apps/ui/src/components/plugins/WhatsAppPlugin.tsx`, `/api/integrations/whatsapp`, `PluginsSection.tsx`, `EmailPlugin.tsx`, `AntigravityPlugin.tsx`) — WhatsApp muncul di **Saluran chat**, seluruh kartu plugin seragam (`Terhubung` / `Hubungkan`), dan mendukung switch bahasa **ID / EN**.
- [x] **Pondasi Cron "No-Agent Mode"** (`apps/core/src/jobs/no-agent.ts`) — `runNoAgentCheck()` untuk eksekusi cek terjadwal 0 token LLM (`non_empty_stdout`, `non_zero_exit`, `always`).
- [x] **UX Git Graph Collapsible** (`apps/ui/src/components/chat/GitGraph.tsx`) — bagian `Recent Commits` / `Outgoing Changes` bisa di-expand/collapse sejajar dengan `Repositories` & `Changes`.

### B. Gap P0 — Prioritas Tertinggi (Selesai Semua ✅)
- [x] **Badge Model Fallback di UI Chat** (`apps/core/src/models/fallback-gateway.ts`, `apps/ui/src/components/chat/MessageItem.tsx`) — `FallbackModelGateway` menyisipkan marker `<!--viper:fallback:provider:model-->` saat failover berhasil, dan `MessageItem.tsx` merender pill badge **Cadangan / Fallback** di chat bubble.
- [x] **Expose `execute_code` Tool ke MCP Server & Sandbox** (`apps/core/src/python/mcp.ts`) — `registerPythonTools()` menerima opsional `PythonRpcHandlers`; saat ada handler, `python_execute` otomatis memulai loopback `ToolRpcServer` dan menyuntikkan `VIPER_RPC_URL`+`VIPER_RPC_TOKEN` ke dalam `params` Python.
- [x] **Hook Otomatis `synthesizeSkillDrafts()` + UI Learned Skills** (`apps/core/src/learning/synthesizer.ts`, `ledger.ts`, `runtime/start.ts`, `skills/route.ts`, `apps/ui/src/components/chat/SidebarSkillsPanel.tsx`) — `synthesizeSkillsFromDb()` berjalan otomatis di background, `GET /api/v1/skills` menandai `isDraft`, dan sidebar Skills memiliki filter **Learned / Draft** + badge **Auto Draft**.
- [x] **Adapter Telegram & Email di `ChannelRegistry`** (`apps/core/src/channels/telegram-adapter.ts`, `email-adapter.ts`, `registry.ts`) — `TelegramChannelAdapter` (wraps `BotSupervisor`) dan `EmailChannelAdapter` (wraps `EmailStore`) teregistrasi di `sharedChannelRegistry`.

### C. Gap P1 — Skalabilitas, Memori & Automasi
- [x] **Integrasi `runNoAgentCheck` ke `jobs/manager.ts`** (`apps/core/src/jobs/manager.ts`, `types.ts`) — `JobStartInput` mendapat field `mode?: "agent" | "script"`; saat `mode: "script"`, `JobManager.start()` menjalankan `runNoAgentCheck()` langsung tanpa queue & tanpa LLM token, mengembalikan `{ triggered, stdout, stderr, durationMs }`.
- [x] **Webhook Triggers** (`apps/core/src/jobs/webhook.ts`) — `registerWebhookRoutes()` & `verifyWebhookSignature()` menyediakan endpoint `POST /api/webhooks/jobs/:id` dengan verifikasi HMAC-SHA256 (`X-Hub-Signature-256` / `X-Viper-Signature`).
- [x] **Adapter Kanal Tambahan (Slack & Discord)** (`apps/core/src/channels/slack-adapter.ts`, `discord-adapter.ts`) — implementasi `SlackChannelAdapter` (`auth.test`, `chat.postMessage`) dan `DiscordChannelAdapter` (`users/@me`, `channels/:id/messages`) berbasis `ChannelAdapter`.
- [x] **Dual Curated Memory UI & Hybrid Recall** (`apps/core/src/memory/search.ts`, `apps/ui/src/components/chat/MemoryPanel.tsx`, `apps/ui/src/components/settings/ProjectMemoryPanel.tsx`) — editor dual memory (User Memory & Project Memory) di **Settings → Memory** serta hybrid BM25F + Semantic recall (`project_memory_search`, `viper_memory_search`).
- [x] **Audit Prompt Caching Stability** (`apps/core/src/runtime/instructions.ts`, `instructions-v2.ts`, `prefix-probe.ts`) — teraudit: tanggal prefix memakai granularitas harian UTC (`YYYY-MM-DD`, deterministik sepanjang hari) dan `PrefixProbe` aktif memantau prefix cache hits.

### D. Gap P2 — Isolasi, CLI & Ekosistem Lanjutan
- [x] **Interactive CLI (`./viper chat`) & ACP Server** (`apps/core/src/cli/chat.ts`, `acp.ts`) — mode chat terminal interaktif (`runInteractiveChat`) dan server JSON-RPC 2.0 ACP (`handleAcpRequest`, `startAcpStdioServer`) untuk IDE.
- [x] **Docker / SSH Execution Sandbox Runner** (`apps/core/src/sandbox/docker-engine.ts`, `ssh-engine.ts`, `adaptive-runner.ts`) — eksekusi kode berisiko di dalam container Docker atau host SSH terisolasi melalui `AdaptiveSandboxRunner`.
- [x] **Multi-Profile Isolation (`--profile` / `VIPER_HOME`)** (`apps/core/src/config/profile.ts`) — `resolveProfileHome()` memisahkan `.viper/profiles/<name>/` (state, data, skill, log) untuk workspace kerja vs pribadi.
- [x] **ShareGPT Trajectory Export** (`apps/core/src/conversations/sharegpt.ts`) — `toShareGpt()` & `toShareGptJsonl()` untuk mengekspor riwayat percakapan & tool calls ke format ShareGPT JSONL.

