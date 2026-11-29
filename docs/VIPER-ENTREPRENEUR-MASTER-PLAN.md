# Viper Pro — Master Plan: Personal AI Operating System untuk Pengusaha

**Target:** Menjadikan Viper Pro sebagai asisten eksekutif & agen otonom "tanpa batas" yang berjalan dari laptop Anda—mampu mengendalikan aplikasi desktop, browser, file lokal, komunikasi, dan operasional lintas perusahaan secara aman dan efisien.

**Inspirasi Arsitektur GitHub:** `screenpipe/screenpipe`, `simular-ai/Agent-S`, `browser-use/browser-use`, `block/goose`, `openinterpreter/openinterpreter`, `ankithjha67/JARVIS`, `mcp-use/mcp-use-voice-assistant`, `NousResearch/hermes-agent`, `openclaw/openclaw`.

---

## Arsitektur Besar ("JARVIS-Style" Entrepreneur Stack)

```
┌─────────────────────────────────────────────────────────────────────────┐
│  1. INPUT & SENSES (Cara Anda Memberi Perintah)                         │
│  • Web UI + Menu Bar Tray + Global Hotkey (Cmd+Shift+V)                 │
│  • Voice Command (faster-whisper STT lokal + TTS ringkas)               │
│  • Remote Mobile Control (WhatsApp / Telegram → Laptop Execution)       │
│  • Ambient Screen & Meeting Memory (OCR layar + transkrip rapat)        │
├─────────────────────────────────────────────────────────────────────────┤
│  2. BRAIN, MEMORY & ISOLATION (Otak & Konteks Bisnis)                   │
│  • Multi-Profile per PT/Usaha (--profile pt-a / --profile personal)     │
│  • Dual Memory + Provenance + Anti-Poisoning + 3-Phase Dreaming         │
│  • Dynamic User Modeling + SOUL.md per Perusahaan                       │
├─────────────────────────────────────────────────────────────────────────┤
│  3. HANDS & EXECUTION (Aksi Tanpa Batas di Laptop & Web)                │
│  • Native OS Accessibility + Vision GUI (Agent-S / UI-TARS)             │
│  • Browser-Use Automation (Form, Portal Pemerintah/Bank, Scraping)      │
│  • JS/Python Code Mode + 11 GitHub Tools + Office/Excel Packager        │
│  • Docker / SSH / Cloud Sandbox untuk tugas berisiko tinggi             │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## Roadmap Pengembangan Bertahap

### Fase 1 — Kontrol Penuh Laptop & Browser (Desktop + Web Mastery)
*Inspirasi: `simular-ai/Agent-S`, `block/goose` (Computer Controller), `browser-use/browser-use`*

1. **OS Accessibility Tree + Vision Clicking (`computer-use` v2)**
   - Gabungkan screenshot + macOS Accessibility API (`AXUIElement` / Windows UIA) agar Viper bisa klik tombol, baca tabel, dan isi form di **aplikasi desktop mana saja** (Excel, Finder, WhatsApp Desktop, e-Faktur/Coretax, software akuntansi) tanpa meleset koordinat.
2. **Smart Browser Autopilot (`browser-use` pattern)**
   - Tingkatkan tool browser agar mengenali elemen interaktif DOM secara otomatis (`[1] Input Email`, `[2] Tombol Submit`) dengan auto-retry saat pop-up/redirect muncul, plus *session persistence* (cookie/login tersimpan aman per profil bisnis).
3. **File & Document Watcher (`~/Downloads` & Folder Bisnis)**
   - Saat ada invoice PDF, KTP, NPWP, atau rekening koran masuk ke folder tertentu, Viper otomatis mengekstrak data ke Excel, menamai ulang rapi, dan mengarsipkan ke folder perusahaan terkait.

---

### Fase 2 — Ambient Memory & Voice Control (Otak yang Selalu Mengikuti Anda)
*Inspirasi: `screenpipe/screenpipe`, `lynote-ai/local-ai-note-taker`, `mcp-use-voice-assistant`*

1. **Meeting & Audio Transcriber Lokal (`faster-whisper`)**
   - Rekam ringkasan audio meeting (Zoom/GMeet/offline) secara lokal (100% privat, tidak dikirim ke cloud pihak ketiga), ubah jadi notulen terstruktur, daftar *action items*, PIC, dan deadline—lalu otomatis tawarkan draft email/WhatsApp follow-up.
2. **Ambient Screen Context (Opt-in, Lokal)**
   - Simpan snapshot OCR ringan (setiap N detik saat aktif, dengan blacklist aplikasi sensitif seperti password manager/m-banking) sehingga Anda bisa bertanya: *"tadi pagi saya buka dashboard yang mana ya?"* atau *"lanjutkan dokumen yang barusan saya baca"*.
3. **Voice Hotkey & Menu Bar App**
   - Aplikasi tray macOS/Windows ringan dengan shortcut global (`Cmd+Shift+V`): tekan → bicara perintah dalam Bahasa Indonesia → Viper langsung eksekusi di background dan melaporkan hasil lewat suara/notifikasi.

---

### Fase 3 — Chief-of-Staff Otomatis untuk Pengusaha (Proactive Business Ops)
*Inspirasi: `ankithjha67/JARVIS`, `openclaw/openclaw` (Heartbeat + Cron), `Mastra`*

1. **Morning Executive Briefing (Otomatis jam 08:00)**
   - Menggabungkan 0-token `HeartbeatRunner` + ringkasan pagi:
     - Email penting/invoice jatuh tempo hari ini
     - Jadwal Google Calendar + persiapan materi rapat
     - Eskalasi WhatsApp dari tim/klien (`whatsapp-escalation-radar`)
     - Status PR/deploy/issue GitHub proyek aktif
2. **Remote Laptop Control dari HP (WhatsApp / Telegram)**
   - Anda sedang di luar kantor → kirim pesan ke bot Telegram/WhatsApp pribadi Anda: *"cek laporan penjualan bulan ini di laptop dan kirim PDF-nya ke sini"*.
   - Viper mengeksekusi di laptop, mengirim file PDF/Excel langsung ke chat HP Anda, dan meminta 1-tap approval jika ada aksi sensitif (kirim email ke klien, merge PR, atau transfer/pembayaran).
3. **Paket Skill Khusus Pengusaha (`skills/`)**
   - `legal-notaris-ahu`: paketkan berkas pendirian PT/CV/perubahan akta + Excel isian otomatis (melanjutkan `proactive-doc-packager`).
   - `finance-cashflow-cfo`: rekap mutasi rekening/invoice/tagihan ke laporan arus kas + proyeksi runway.
   - `vendor-procurement`: bandingkan penawaran PDF dari beberapa vendor ke tabel perbandingan harga & termin pembayaran.
   - `hr-recruitment-screener`: ekstrak CV kandidat ke tabel skor kesesuaian + jadwal interview otomatis.

---

### Fase 4 — Multi-Perusahaan & Keamanan "Tanpa Batas tapi Tetap Terkendali"
*Inspirasi: `openinterpreter/openinterpreter`, `mem0`, `OpenHands`*

1. **Isolasi Multi-Bisnis (`--profile`)**
   - Satu klik berpindah profil (`PT Maju`, `Bisnis Kuliner`, `Pribadi`): database memori, token Google/GitHub, riwayat chat, dan folder output terpisah total agar data antar usaha tidak pernah tertukar.
2. **Tiered Guardrails (Bebas Berkarya, Aman dari Bencana)**
   - **Auto-Run (Bebas Tanpa Tanya):** baca file, riset web, analisis Excel, buat draft dokumen/kode, cek status server.
   - **1-Tap Approval (Konfirmasi Cepat):** kirim email/WA keluar ke pihak eksternal, hapus file permanen, ubah konfigurasi produksi, atau transaksi finansial.
   - **Audit Trail Lengkap:** setiap aksi tersimpan di ledger agar Anda selalu bisa mengecek apa yang dilakukan agen dan melakukan rollback jika perlu.

---

## Rekomendasi Eksekusi Terdekat (Quick Wins)

1. **Menu Bar / Hotkey Launcher + Remote Telegram/WhatsApp Command** → langsung memberi sensasi "JARVIS di laptop & HP".
2. **OS Accessibility Tree (`AXUIElement`) pada `computer-use`** → membuat kontrol aplikasi desktop macOS/Windows jauh lebih akurat daripada klik koordinat buta.
3. **Morning Briefing Otomatis (`HeartbeatRunner` + Google + WhatsApp + GitHub)** → menghemat 30–60 menit kerja eksekutif setiap pagi.
4. **Meeting Transcriber Lokal (`faster-whisper`)** → langsung mengubah setiap rapat menjadi notulen + Excel/Docs *action items* otomatis.
