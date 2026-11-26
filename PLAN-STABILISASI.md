# PLAN STABILISASI & OTONOMI VIPER PRO

Checklist terstruktur untuk menstabilkan pemakaian harian Viper Pro, menghadirkan kendali desktop Windows (`computer_use`), dan membangun aksi proaktif terjadwal (*Ambient Autonomy*) beserta saluran notifikasi Email SMTP.

> **Catatan:** Seluruh verifikasi & penambahan test suite ditempatkan di **Phase 4 (terakhir)** setelah implementasi kode selesai.

---

## Phase 1 — Fondasi Stabilisasi & Efisiensi Konteks (Baseline)
- [x] **Prompt v2 Modular Default**: Mengaktifkan `instructions-v2.ts` sebagai default agar system prompt hemat token & mendukung prompt caching.
- [x] **Claude OAuth Bridge Priority & Pemulihan Kuota**: Deteksi kredensial Pro vs `ANTHROPIC_API_KEY`, switch sumber auth satu klik, dan tombol pemulihan cepat di `ChatErrorBanner`.
- [x] **Keamanan & Kebersihan Data**:
  - [x] Penguatan guard mode `always_allow` untuk payload encoded / inline script ([approval-guard.ts](apps/ui/src/lib/chat/approval-guard.ts)).
  - [x] Pembersihan otomatis folder `input/` berdasarkan umur & kuota ([cleanup.ts](apps/ui/src/app/api/attachment/cleanup.ts)).
  - [x] Mengganti penyimpanan secrets `localStorage` pada `ConnectorPlugins` dengan kartu katalog jujur + UI ramah pengguna untuk `External MCP Servers` ([McpAddDialog.tsx](apps/ui/src/components/plugins/McpAddDialog.tsx)).
- [x] **Context Handoff & Banner Pengingat**:
  - [x] Indikator header interaktif (`ContextWindowBadge`), slash command `/split` (`/handoff`, `/compact`), chip edit konteks di Composer, dan banner pengingat dengan opsi aksi ([ContextReminderBanner.tsx](apps/ui/src/components/chat/ContextReminderBanner.tsx)).
- [ ] **Dogfooding Harian & Audit Metrik Nyata** *(Operasional setelah restart)*:
  - [ ] Gunakan Viper Pro untuk pekerjaan coding/browsing/riset harian 1–2 minggu dan catat tool yang sering gagal atau lambat.
  - [ ] Tinjau laporan pemakaian token & cache hit ratio dari `viper_engine.model_calls` ([summary.ts](apps/core/src/usage/summary.ts)).

---

## Phase 2 — `computer_use` Native untuk Windows
- [x] **Driver Platform Windows (`apps/core/src/tools/os/windows-desktop.ts`)**:
  - [x] `list_apps` & `list_windows`: enum jendela aktif + PID + judul window lewat PowerShell `Get-Process` (`MainWindowTitle`).
  - [x] `focus_app`: aktifkan/restore jendela target via Win32 `ShowWindow` + `SetForegroundWindow`.
  - [x] `capture`: tangkap layar virtual penuh (multi-monitor aware via `SystemInformation.VirtualScreen` + `Drawing.Graphics.CopyFromScreen`) ke `output/browser/desktop_*.png`.
  - [x] `click`, `double_click`, `right_click`: gerakan & klik kursor via Win32 `SetCursorPos` + `mouse_event`.
  - [x] `scroll`: dukungan gulir mouse (`MOUSEEVENTF_WHEEL`) ke atas/bawah.
  - [x] `type` & `key`: ketik teks & shortcut keyboard (`ctrl+c`, `alt+tab`, `enter`, `esc`, `tab`, dll.) lewat `System.Windows.Forms.SendKeys` / Win32 keyboard event dengan sanitasi `-EncodedCommand`.
- [x] **Wiring di [computer-use.ts](apps/core/src/tools/os/registry/computer-use.ts) & Dokumentasi**:
  - [x] Rute `win32` pada semua handler `executeComputerUse` (hapus pesan macOS-only ketika berjalan di Windows).
  - [x] Perbarui deskripsi tool `computer_use` & skill [SKILL.md](apps/core/skills/computer-use/SKILL.md) agar mencakup alur Windows + macOS secara akurat.

---

## Phase 3 — Aksi Proaktif & Terjadwal (*Ambient Autonomy*) + Saluran Email SMTP
- [x] **Penjadwalan Periodik Agen (`agent_schedules`)**:
  - [x] Tambah skema tabel `viper_pro.agent_schedules` & `viper_pro.agent_deliveries` di SQLite & PostgreSQL ([schema.ts](apps/core/src/multi-agent/schema.ts), [sqlite-schema.ts](apps/core/src/workspace/sqlite-schema.ts), [workspace/schema.ts](apps/core/src/workspace/schema.ts)).
  - [x] Tambah CRUD jadwal berulang & pengiriman proaktif di [schedules.ts](apps/core/src/multi-agent/schedules.ts) + loop [scheduler.ts](apps/core/src/multi-agent/scheduler.ts).
  - [x] Tambah router notifikasi otomatis ke saluran **Telegram** dan/atau **Email SMTP** di [notify.ts](apps/core/src/channels/notify.ts) yang terhubung ke [host.ts](apps/core/src/runtime/host.ts) & [start.ts](apps/core/src/runtime/start.ts).
  - [x] Tambah endpoint API `/api/v1/agents/persistent/:id/schedules` di [schedule-routes.ts](apps/core/src/multi-agent/schedule-routes.ts).
  - [x] Tambah UI kelola jadwal berulang & target notifikasi pada [AgentSchedulesPanel.tsx](apps/ui/src/components/settings/AgentSchedulesPanel.tsx), [PersistentAgents.tsx](apps/ui/src/components/settings/PersistentAgents.tsx), dan [api.ts](apps/ui/src/lib/agents/api.ts).
- [x] **Integrasi & Skill Email SMTP (Zero Extra Dependency)**:
  - [x] Client SMTP native Node.js (`net`/`tls`) mendukung SMTPS (`465`), STARTTLS (`587`), `AUTH LOGIN`/`PLAIN`, dan validasi alamat aman ([smtp.ts](apps/core/src/channels/email/smtp.ts)).
  - [x] Penyimpanan konfigurasi SMTP terenkripsi via `SecretBox` ([store.ts](apps/core/src/channels/email/store.ts) + fallback env `VIPER_SMTP_*`).
  - [x] Endpoint API `/api/pro/integrations/email` (`GET`, `PUT`, `POST /test`, `DELETE`) di [routes.ts](apps/core/src/channels/email/routes.ts).
  - [x] MCP tools `email_status` (read-only) & `email_send` (terjaga approval) di [mcp.ts](apps/core/src/channels/email/mcp.ts), [os-mcp-server.ts](apps/core/src/server/os-mcp-server.ts), [engine-options.ts](apps/core/src/runtime/engine-options.ts), & [instruction-topics.ts](apps/core/src/runtime/instruction-topics.ts).
  - [x] Skill bawaan [apps/core/skills/email-smtp/SKILL.md](apps/core/skills/email-smtp/SKILL.md).
  - [x] UI konfigurasi SMTP Email di Pengaturan → Plugins ([EmailPlugin.tsx](apps/ui/src/components/plugins/EmailPlugin.tsx), [PluginsSection.tsx](apps/ui/src/components/plugins/PluginsSection.tsx)).

---

## Phase 4 — Verifikasi & Test Suite (Terakhir)
- [x] Unit test Windows & cross-platform `computer_use` ([computer-use.test.mjs](apps/core/tests/computer-use.test.mjs)).
- [x] Unit test skema migrasi + recurring scheduler `agent_schedules` ([agent-schedules.test.mjs](apps/core/tests/agent-schedules.test.mjs) & pembaruan [schema-upgrade.test.mjs](apps/core/tests/schema-upgrade.test.mjs)).
- [x] Unit test SMTP protocol client & store ([email-smtp.test.mjs](apps/core/tests/email-smtp.test.mjs)).
- [x] Unit test UI `AgentSchedulesPanel` & `EmailPlugin` ([EmailPlugin.test.tsx](apps/ui/src/components/plugins/EmailPlugin.test.tsx)).
- [x] Jalankan verifikasi menyeluruh `npm run verify` (core check, UI check/lint/vitest, seluruh core test & launcher test).
- [x] Rapikan commit per modul secara terpisah & instruksikan `./viper restart`.
