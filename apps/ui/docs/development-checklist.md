# Catatan konteks Viper Pro

Checklist berikut mencatat pekerjaan historis UI asal, bukan persyaratan setup atau daftar tugas Viper Pro saat ini. Lihat [architecture.md](architecture.md).

# Development checklist viper-ui

Centang **hanya** setelah acceptance di [plan](development-plan.md) terpenuhi dan bukti dicatat di [progress](progress.md).
Pemilik adalah usulan; ganti kolom "Pemilik" saat mengklaim task (tulis juga klaimnya di progress).

| Status | ID | Task | Pemilik (usulan) | Bergantung pada |
| --- | --- | --- | --- | --- |
| [x] | UX-AGENT-READABILITY | Progres agen, jawaban Markdown, kontrol chat dan pengaturan responsif | Codex | UX-VIPER-MARK |
| [x] | UX-VIPER-MARK | Logo Viper satu warna, ikon aplikasi dan balasan asisten tanpa avatar | Codex | UX-WORKSPACE |
| [x] | UX-WORKSPACE | Tata visual chat, navigasi, beranda dan tema responsif | Codex | — |
| [ ] | UX-CHAT-HISTORY | Riwayat terbaru dengan pagination dan bukti pemeriksaan proyek | Codex | U2-01 |
| [ ] | UX-PLUGIN-MODAL | Redesign modal plugin dan kartu responsif | Codex | — |
| [ ] | UX-TOKEN-USAGE | Penggunaan token kueri sesuai akun di header chat | Codex | — |
| [ ] | U-SA-01 | Live sub-agent activity, bounded history and reconnect | Codex | PLAN-SUBAGENTS |
| [x] | U0-01 | Scaffold Next.js 16 + Tailwind + check | Claude | — |
| [x] | U0-02 | Tema + komponen dasar (gaya shadcn) | Gemini | U0-01 |
| [x] | U0-03 | Kontrak `useChat` + `MockChatDriver` | Claude | U0-01 |
| [x] | U1-01 | viper-host minimal (auth SSO, scope), repo `../viper-host` | Claude | A-10, A-11 |
| [x] | U1-02 | Pemetaan app → connection + instruksi (`config/apps.json`, satu app) | Claude | U1-01 |
| [x] | U1-03 | Same-origin rewrite `/viper-api` (pengganti CORS); uji SSE di U2-01 | Claude | U1-01 |
| [ ] | U1-04 | Engine: `GET /api/v1/conversations` | GPT (lane engine) | — |
| [x] | U2-01 | `HttpChatDriver`: client HTTP + SSE + reconnect (live via `/viper-api`) | Claude | U0-03 |
| [ ] | U2-02 | Auth browser: cookie ✓, 401 ✓; sisa: token lewat `postMessage` untuk app beda domain (belum dibutuhkan pilot) | Claude | U2-01 |
| [x] | U2-03 | Tampilan percakapan + streaming + Markdown | Gemini | U0-02 (pakai mock; U2-01 tidak memblokir) |
| [x] | U2-04 | Kartu approval + form klarifikasi | Gemini | U2-03 |
| [x] | U2-05 | Riwayat percakapan | Gemini | U2-03, U1-04, D-04 |
| [x] | U2-06 | Status loading/error + i18n id/en | Gemini | U2-03 |
| [x] | U2-07 | Landing page `/` (publik) | Gemini | U0-02 |
| [x] | U2-08 | Routing + sign-in redirect ke `LAUNCHPAD_URL` + guard + sesi berakhir (401) | Claude | U2-02, D-06 |
| [x] | U3-01 | Halaman `/embed` (layout panel) | Gemini | U2-03, U2-08 |
| [x] | U3-02 | Loader `embed.js` (panel slide, push/overlay) | Gemini | U3-01 |
| [x] | U3-03 | Protokol `postMessage` + validasi origin (ready/context/visibility/unread/close; konteks sampai ke model) | Claude | U3-02 |
| [x] | U3-04 | Keamanan embed: header per route (`frame-ancestors`), review di `docs/security-review.md` | Claude | U3-03 |
| [x] | U3-05 | Perapihan embed, sembunyikan pengaturan, hentikan konteks otomatis | GPT | U3-03 |
| [x] | U4-01 | Ikon header + loader di workspace.duluin | Gemini | U3-02 |
| [x] | U4-02 | Konteks halaman (opsional) | Gemini | U4-01 |
| [x] | U4-03 | E2E lokal Playwright (jawaban + approval tolak + tutup panel), `docs/e2e.md` | Claude | U4-01, U1-03 |
| [ ] | U5-01 | Build, deploy, dokumen pemasangan | GPT (Compose terpisah); user/DevOps (domain/rilis) | U4-03, D-03 |
| [ ] | U5-02 | Paket `@duluin/viper-widget` (opsional) | Gemini | U5-01 |
| [x] | UM-01 | Memori pengguna: pengaturan, koreksi/hapus dan kartu saran yang direview | GPT | Engine memory API |
| [ ] | UX-DOWNLOADS | Lampiran file hasil Viper yang bisa diunduh (wajib login, tanpa token di URL) | Viper | viper-pro `/files` |

## Ringkasan

- Fase U0: 3/3 · U1: 3/4 · U2: 6/8 · U3: 4/4 · U4: 2/3 · U5: 0/2 → **18/24**
- Keputusan terbuka: D-03 – D-06 ([decisions](decisions.md)).
