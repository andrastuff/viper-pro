# Viper Pro — Roadmap Keunggulan vs Hermes Agent & OpenClaw

**Terakhir diperbarui:** 29 November 2026  
**Referensi:** `docs/HERMES-AGENT-COMPARISON.md`, `NousResearch/hermes-agent`, `openclaw/openclaw`

---

## 1. Status Pekerjaan di File Roadmap Ini: **100% Selesai (Phase 1 & Phase 2)**

Seluruh item pada daftar roadmap awal (termasuk P0–P2 dan 4 fitur riset OpenHands/Devin/Claude Agent SDK) sudah diimplementasikan dan lulus unit test (`apps/core` 17/17 pass, `apps/ui` 34/34 pass):

- [x] **Lazy Tool Surface** (`apps/core/src/tools/tool-search.ts` — `selectLazyToolSurface`)
- [x] **UI Skill Workshop: Version History & Rollback** (`apps/ui/src/components/chat/skills/SkillDetailModal.tsx`, `apps/ui/src/lib/skills/client.ts`)
- [x] **3-Phase Dreaming Consolidation** (*Light → REM → Deep Sleep*, `apps/core/src/dreaming/consolidation.ts`)
- [x] **`SOUL.md` per Workspace + Dynamic User Modeling** (`apps/core/src/runtime/instructions-v2.ts`, `apps/core/src/memory/user-model.ts`)
- [x] **1-Click GitHub / URL Skill Importer** (`POST /api/v1/skills/import` di `apps/core/src/skills/route.ts`)
- [x] **Ephemeral Cloud Sandbox Backend** (`apps/core/src/sandbox/cloud-engine.ts`, `adaptive-runner.ts`)
- [x] **Strict Read-Only Plan Mode Lock** (`apps/core/src/runtime/plan-lock.ts`)
- [x] **Proactive Pre-Turn Token Compaction Trigger (>=75%)** (`apps/core/src/runtime/compaction.ts`)
- [x] **Test-First Self-Correction Harness (Red → Green)** (`apps/core/src/evolution/tdd-harness.ts`)
- [x] **Live Eval & Benchmark Dashboard** (`apps/core/src/evolution/benchmark-route.ts`, `apps/ui/src/components/chat/EvalDashboardSection.tsx`, `SystemStatusDialog.tsx`)
- [x] **Proactive Document & Form Packager Skill** (`skills/proactive-doc-packager/SKILL.md` + `DELIVERABLES_RULE`)
- [x] **UX Preview Auto-Hide History Sidebar** (`apps/ui/src/components/chat/ChatScreen.tsx`) & **4-Column Image Artifact Grid** (`ArtifactCard.tsx`, `DownloadsSummary.tsx`)

---

## 2. Daftar Skill & Kapabilitas: Hermes Agent vs OpenClaw vs Viper Pro

### A. Skill & Kapabilitas **Hermes Agent** (`NousResearch/hermes-agent`)
| Kategori | Skill / Kapabilitas Hermes | Status di Viper Pro |
|---|---|---|
| **Learning & MLOps** | Closed Learning Loop (`SKILL.md` auto-synthesis) | ✅ `synthesizer.ts` + auto-refine |
| **Learning & MLOps** | ShareGPT Trajectory Export | ✅ `conversations/sharegpt.ts` |
| **Learning & MLOps** | RL / Atropos Trajectory Batching | ⏳ Opsional (khusus fine-tuning) |
| **Memory & Modeling** | Honcho Dual-Peer User Modeling | ✅ `memory/user-model.ts` (lightweight) |
| **Memory & Modeling** | `MEMORY.md` + `USER.md` | ✅ Dual Memory + Provenance + Anti-Poisoning |
| **Execution & Sandbox** | Local, Docker, SSH, Cloud (Modal/Daytona) | ✅ `native`, `docker`, `ssh`, `cloud` |
| **Code & Tooling** | Python RPC Programmatic Tool Calling | ✅ `rpc-bridge.ts` + `code-mode.ts` (JS VM + Batch) |
| **Channels** | Telegram, Discord, Slack, WhatsApp | ✅ Semua adapter tersedia di `channels/` |
| **Skill Pack** | GitHub Workflows (PR/Issue/Repo Edit) | ✅ `integrations/github/` (11 MCP tools) |
| **Skill Pack** | Office / Docs / Slides / Data Plotter | ✅ `office-docs`, `narrated-slideshow`, `python-data-plotter`, `proactive-doc-packager` |
| **Skill Pack** | Community Hub (`agentskills.io`) | 🟡 Backend `POST /api/v1/skills/import` siap; UI catalog belum |
| **Skill Pack** | Security Audit, Diagram Architect, CI/CD Doctor | ❌ Belum dibuat sebagai `SKILL.md` bawaan |

### B. Skill & Kapabilitas **OpenClaw** (`openclaw/openclaw`)
| Kategori | Skill / Kapabilitas OpenClaw | Status di Viper Pro |
|---|---|---|
| **Dreaming** | 3-Phase Consolidation (*Light → REM → Deep Sleep*) | ✅ `dreaming/consolidation.ts` (perlu jadwal cron otomatis) |
| **Skill Workshop** | Versioning, Rollback & Approval Governance | ✅ Backend + UI History & Rollback; Diff viewer belum |
| **Code Mode** | Hidden Tool Surface + On-Demand Search + VM Exec | ✅ `selectLazyToolSurface` + `viper_tool_search` + `viper_code_mode` |
| **Session Pruning** | Cache-Aware Observation Masking | ✅ `smart-context.ts` (`cachedPrefixMsgCount` + chunk read) |
| **Persona** | `SOUL.md` per Workspace | ✅ `loadWorkspaceSoul()` di `instructions-v2.ts` |
| **Proactivity** | Cron + Heartbeat + Webhooks | ✅ `jobs/no-agent.ts`, `heartbeat.ts`, `webhook.ts` |
| **Subagents** | Nested Delegation + Parallel Execution | ✅ `agents/delegation.ts` + `worktree_worker` |

---

## 3. Apa yang Masih Harus Dikerjakan Lagi (Phase 3 — Production Wiring & Polish)

Agar seluruh modul di atas tidak hanya berdiri sebagai library/unit-test melainkan bekerja penuh di produksi:

1. **[P0] Wire Penuh Harness ke Loop Eksekusi Utama**
   - Hubungkan `PlanModeLock` ke `os-mcp-server.ts` (toggle Plan/Execute mode dari Composer UI).
   - Hubungkan `shouldCompactPreTurn` + `compactConversationState` ke `smart-gateway.ts` agar auto-compact berjalan otomatis sebelum context menyentuh 75%.
   - Hubungkan `selectLazyToolSurface` ke registrasi tool `os-mcp-server.ts` / `integrations/mcp/hub.ts` saat tool > 25.

2. **[P0] Jadwalkan `runThreePhaseDreaming` & `HeartbeatRunner` di Background**
   - Jalankan `runThreePhaseDreaming()` otomatis di `runtime/start.ts` (`startBackground()`), misalnya setiap 6 jam atau saat idle, dengan backup snapshot sebelum menulis memori.
   - Tambahkan UI sederhana untuk mendaftarkan probe `HeartbeatRunner` (mis. pantau PR GitHub atau healthcheck URL).

3. **[P1] Lengkapi UI Skill Workshop & Cost Trend Dashboard**
   - Tambah **Diff Viewer** antar versi skill & form **Import dari GitHub/URL** di `SkillUploadTab.tsx` / `SkillDetailModal.tsx`.
   - Tambah grafik **Token Cost & Cache Hit % per Model** di `EvalDashboardSection.tsx` (membaca data historis dari `usageDb`).

4. **[P1] Tambah Paket Skill Bawaan (Menyamai 40+ Skill Hermes/OpenClaw)**
   - `skills/code-security-audit/SKILL.md` — audit keamanan OWASP, secret leak, SQL injection, dan auth bypass.
   - `skills/diagram-architect/SKILL.md` — generator arsitektur Mermaid / ERD / Sequence Diagram rapi.
   - `skills/ci-cd-doctor/SKILL.md` — diagnosa error GitHub Actions, Docker build, dan typecheck/test failures.
   - `skills/data-analyst-excel/SKILL.md` — analisis CSV/XLSX multi-sheet dengan pivot ringkasan & chart otomatis.
