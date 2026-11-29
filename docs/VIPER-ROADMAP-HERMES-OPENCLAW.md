# Viper Pro — Roadmap Keunggulan vs Hermes Agent & OpenClaw

**Tanggal:** 29 November 2026  
**Referensi:** `docs/HERMES-AGENT-COMPARISON.md`, `NousResearch/hermes-agent`, `openclaw/openclaw`

---

## 1. Status Saat Ini (Sudah Diimplementasikan di Viper Pro)

Seluruh fondasi utama dari roadmap Hermes & OpenClaw sudah terpasang dan terverifikasi di `apps/core` dan `apps/ui`:

- **Autonomous Learning & Skill Governance**
  - Auto-synthesis & auto-refinement `SKILL.md` dari ledger (`apps/core/src/learning/synthesizer.ts`, `ledger.ts`).
  - Skill Versioning & Rollback (`apps/core/src/skills/versioning.ts`, `route.ts`: `GET /api/v1/skills/:name/versions`, `POST /api/v1/skills/:name/rollback`).
- **Memory Architecture & Guardrails**
  - Dual Curated Memory (User & Project) dengan hybrid BM25F + Semantic recall (`apps/core/src/memory/search.ts`).
  - Memory Provenance & Anti-Poisoning Guard (`apps/core/src/memory/guard.ts`, `store.ts`).
  - Session-once `workspace_briefing` cache (`apps/core/src/memory/mcp.ts`).
- **Token, Cache & Context Optimization**
  - Cache-Aware Session Pruning dengan `cachedPrefixMsgCount` (`apps/core/src/runtime/smart-context.ts`).
  - Per-chunk read deduplication & repeated-read `ThrashingGuard` (`apps/core/src/runtime/thrashing-guard.ts`).
  - JS Code Mode (`viper_code_mode`) & Batching Macro (`viper_batch_tools`) (`apps/core/src/tools/code-mode.ts`, `apps/core/src/python/rpc-bridge.ts`).
  - Dynamic Tool Search (`ToolCatalogIndex`, `viper_tool_search`) terpasang di `os-mcp-server.ts`.
- **Sandbox, Multi-Agent & Extensibility**
  - Docker + Native + SSH Sandbox Runner (`apps/core/src/sandbox/docker-engine.ts`, `ssh-engine.ts`, `adaptive-runner.ts`).
  - Nested Subagent Delegation dengan batas kedalaman & budget turunan (`apps/core/src/agents/delegation.ts`, `profiles.ts`).
  - Direct GitHub Integration & 11 MCP Tools (`apps/core/src/integrations/github/client.ts`, `credentials.ts`, `routes.ts`, `mcp.ts`).
  - Proactive Heartbeat 0-Token Runner (`apps/core/src/jobs/heartbeat.ts`) & Webhook Triggers (`apps/core/src/jobs/webhook.ts`).
  - Multi-Profile Isolation (`--profile` / `VIPER_HOME`) (`apps/core/src/config/profile.ts`).
  - Interactive CLI (`apps/core/src/cli/chat.ts`) & ACP JSON-RPC Server (`apps/core/src/cli/acp.ts`).
  - Eval Benchmark Suite (`apps/core/src/evolution/benchmark.ts`).
  - UI ModelPicker berwarna per model/provider + Thinking Effort (`ModelPicker.tsx`, `request.ts`) & 4-column image artifact cards (`ArtifactCard.tsx`, `DownloadsSummary.tsx`).

---

## 2. Detail Fitur Hermes Agent & OpenClaw untuk Ditambahkan Berikutnya

### A. Inspirasi OpenClaw (`openclaw/openclaw`)

#### 1. Lazy Tool Surface (Hidden MCP Tool Schema)
- **Masalah:** Saat banyak MCP server/plugin terhubung, seluruh JSON schema tool tetap dikirim ke LLM pada setiap turn sehingga memboroskan ribuan token input.
- **Solusi OpenClaw:** Menyembunyikan schema tool non-inti di balik `tool_search` dan `code_mode` saat jumlah tool melewati ambang batas.
- **Rencana di Viper:**
  - Tambah mode *lazy surface* di `apps/core/src/server/os-mcp-server.ts` / `integrations/mcp/hub.ts`: jika total tool aktif > 25, hanya kirim schema tool inti + `viper_tool_search` + `viper_code_mode` pada prompt awal; schema lain dimuat *on-demand*.

#### 2. 3-Phase Dreaming Pipeline (*Light → REM → Deep Sleep*)
- **Masalah:** Konsolidasi memori saat ini belum memiliki pemeringkatan bertingkat berbasis utilitas & frekuensi lintas sesi.
- **Solusi OpenClaw:** Sweep terjadwal (atau idle) dalam 3 fase:
  1. **Light Sleep:** Kumpulkan catatan/ledger terbaru dan buang duplikat.
  2. **REM Sleep:** Ekstrak pola berulang, preferensi, dan pitfall lintas percakapan.
  3. **Deep Sleep:** Promosikan hanya kandidat yang lolos skor threshold (*frequency + recall utility*) ke durable memory, dengan backup otomatis.
- **Rencana di Viper:** Perluas `apps/core/src/dreaming/` dengan skor utilitas + jadwal otomatis + backup sebelum menulis.

#### 3. Skill Workshop UI (Diff, Approve Draft & Rollback)
- **Masalah:** Backend `/versions` dan `/rollback` sudah tersedia, tetapi pengguna belum bisa melihat riwayat versi, diff, atau menekan Undo dari UI.
- **Solusi OpenClaw:** Panel review untuk memeriksa `PROPOSAL.md`, diff, dan rollback 1-klik.
- **Rencana di Viper:** Perbarui `apps/ui/src/components/chat/SidebarSkillsPanel.tsx` dengan tab/drawer **Riwayat Versi**, tombol **Approve Draft**, dan **Rollback**.

#### 4. `SOUL.md` per Workspace
- **Masalah:** Aturan gaya komunikasi dan karakter proyek masih terikat di kode `instructions.ts` / `instructions-v2.ts`.
- **Solusi OpenClaw:** File `SOUL.md` opsional di root workspace yang dibaca ke bagian dinamis system prompt.
- **Rencana di Viper:** Tambahkan loader `SOUL.md` (bounded, max 4KB, diperlakukan sebagai instruksi gaya workspace) di `apps/core/src/runtime/instructions-v2.ts`.

---

### B. Inspirasi Hermes Agent (`NousResearch/hermes-agent`)

#### 5. Dynamic User Modeling (ala Honcho Dual-Peer)
- **Masalah:** Preferensi gaya kerja pengguna (mis. bahasa, format UI ringkas, kebiasaan approval, stack favorit) belum dimodelkan secara adaptif lintas sesi.
- **Solusi Hermes:** Memodelkan *User Peer* dan *AI Peer* secara dialektik dan melakukan *non-blocking pre-fetch* sebelum turn dimulai.
- **Rencana di Viper:** Tambahkan modul `apps/core/src/memory/user-model.ts` untuk mengekstrak & merangkum preferensi eksplisit pengguna ke profil terstruktur (`USER.md` / DB), lalu injeksikan secara ringkas di awal sesi.

#### 6. Community Skill Hub & 1-Click GitHub Skill Installer
- **Masalah:** Menginstal skill baru dari repo GitHub atau komunitas masih manual.
- **Solusi Hermes:** Perintah/UI instalasi `SKILL.md` langsung dari hub komunitas (`agentskills.io`) atau URL GitHub.
- **Rencana di Viper:** Manfaatkan `GitHubClient.getContent()` + `detectMemoryPoisoning()` / audit keamanan sebelum mengimpor `SKILL.md` lewat endpoint `POST /api/v1/skills/import`.

#### 7. Ephemeral Cloud Sandbox Backends (Opsional)
- **Masalah:** Tugas build/komputasi berat di Docker lokal tetap memakan CPU/RAM host pengguna.
- **Solusi Hermes:** Mendukung backend cloud ephemeral (Modal / Daytona / Vercel Sandbox) selain Local, Docker, dan SSH.
- **Rencana di Viper:** Tambah adapter `CloudSandboxEngine` di `apps/core/src/sandbox/` jika konfigurasi token cloud sandbox tersedia.

---

## 3. Prioritas Eksekusi & Matriks Dampak

| Prioritas | Fitur | Sumber | Dampak Utama | Target File |
|---|---|---|---|---|
| **P0** | **Lazy Tool Surface** | OpenClaw | Hemat ribuan token per turn saat MCP banyak | `server/os-mcp-server.ts`, `integrations/mcp/hub.ts` |
| **P0** | **UI Skill Workshop (History & Rollback)** | OpenClaw | Kontrol penuh draft skill & undo di UI | `apps/ui/src/components/chat/SidebarSkillsPanel.tsx` |
| **P1** | **3-Phase Dreaming Consolidation** | OpenClaw | Memori jangka panjang bersih & berperingkat | `apps/core/src/dreaming/` |
| **P1** | **`SOUL.md` + Dynamic User Modeling** | OpenClaw + Hermes | Respon tepat sasaran sejak turn pertama | `runtime/instructions-v2.ts`, `memory/user-model.ts` |
| **P1** | **1-Click GitHub/Hub Skill Installer** | Hermes | Ekosistem skill cepat & teraudit | `integrations/github/`, `skills/route.ts` |
| **P2** | **Ephemeral Cloud Sandbox Backend** | Hermes | Isolasi komputasi berat di cloud | `apps/core/src/sandbox/` |
