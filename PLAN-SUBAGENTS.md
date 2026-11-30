# PLAN-SUBAGENTS: sub-agent dalam satu run (paralel), fondasi multi-agent

Status: **P0-P2 selesai dan teruji; P3 sebagian (profil kustom, metrik)** (2026-11-24).

## Status implementasi (2026-11-24)

- Engine (`viper-engine`): migrasi 19-22 (lineage, `run_links`, `waiting_for_agents`, settlement di database, penjaga parkir,
  kunci induk saat settlement), `AgentRunStore`, tool `agent_spawn/wait/status/cancel`, parkir dan pengiriman laporan,
  profil yang mempersempit tool, `GET /api/v1/runs/{id}/agents`. Tes end-to-end PostgreSQL dan SQLite lulus.
- Core: profil bawaan, tier model per run anak (`agents/run-model.ts`), saklar `VIPER_SUB_AGENTS=on` (default mati).
- UI: kartu sub-agent dan persetujuan sub-agent di chat induk.
- UI aktivitas: selama jawaban aktif, tiap anak dipantau lewat stream event run anak. Kartu menampilkan status,
  aktivitas terbaru, waktu pembaruan, dan maksimal 20 aktivitas lifecycle/tool. Koneksi putus ditampilkan terpisah
  dari kegagalan agent; stream disambungkan ulang dari cursor terakhir. Tidak ada panggilan model tambahan.
  Badge hasil spawn diberi label "Saat dibuat" karena hasil tool tersebut adalah snapshot awal. Waktu aktivitas
  dan koneksi stream tidak dianggap sebagai bukti bahwa agent pasti sehat atau macet. Riwayat aktivitas ini
  bersifat sementara di browser; setelah reload, laporan hasil agent tetap tersedia melalui riwayat tool induk.
- Uji sungguhan 2026-11-24 (Qwen via DashScope): dua sub-agent paralel, parkir dan bangun, laporan dirangkum (P1);
  eskalasi tier explorer ke deepseek-v4-pro-0813, penulis kedua ditolak, persetujuan penulis muncul dan kedaluwarsa
  dengan aman saat tidak dijawab (P2). Argumen agent_wait berupa string JSON atau kunci kini diterima.
- P2: eskalasi tier (parameter tier di agent_spawn, hanya naik), profil implementer (writes, satu penulis per tugas,
  ditegakkan saat spawn), biaya per sub-agent (model dan token) di laporan dan UI.
- P3: profil kustom di Pengaturan → Tim agen (`.viper/config/agents.json`, validasi ketat, berlaku tanpa restart),
  metrik per profil (run, tingkat sukses, token/run). Belum: profil dari skill, eval dengan vs tanpa sub-agent,
  dan mode otomatis default (menunggu hasil eval).
- Profil read-only tidak memakai tool git: setiap panggilan git meminta persetujuan (hook/filter repo).

Pemilik rencana: Claude. Implementasi lintas repo: `viper-engine`
(inti), `apps/core` (profil, routing model, wiring), `apps/ui` (tampilan).

## Keputusan implementasi 2026-11-24

- UI chat menyediakan pilihan **Tim agen** dengan mode otomatis dan aktif. Mode otomatis hanya mendelegasikan tugas yang sesuai. Pengaturan mengatur batas paralel dan model. Pilihan baru diaktifkan setelah P1 lengkap.
- Izin anak adalah irisan snapshot saat spawn dan kebijakan terkini saat discovery, approval, resume, dan dispatch. Pencabutan izin langsung berlaku.
- Anggaran token, tool call, waktu dan estimasi biaya dicatat terpisah. Pemakaian yang tidak diketahui ditandai dan tidak dikembalikan sebagai sisa tanpa rekonsiliasi.
- Bila akun hanya memiliki satu model yang memenuhi kebijakan, anak boleh memakai model induk. Penyedia berbeda memerlukan pengaturan akun.
- Klaim path adalah koordinasi, bukan isolasi. Penulis paralel memerlukan worktree atau pembatasan path yang ditegakkan, dan perubahan hasilnya harus diperiksa sebelum digabung.
- P1 harus menguji approval kedaluwarsa, pembatalan ketika approval tertunda, penyelesaian anak bersamaan dengan crash, dan pemulihan tanpa duplikasi.
- Evaluasi kualitas, durasi, dan biaya dengan dan tanpa delegasi menjadi syarat sebelum mode otomatis diaktifkan secara default.

## 0. Ringkasan

Sebuah run bisa memecah pekerjaan menjadi **run anak** yang berjalan paralel, masing-masing dengan scope lebih
sempit (menganalisis kode, menjalankan tes, memeriksa hasil), model yang sesuai bobot pekerjaannya, hak akses yang
**hanya bisa menyempit**, dan budget yang **diambil dari budget induk**. Induk menerima **ringkasan terstruktur**,
bukan transkrip anak.

Keputusan arsitektur yang membuat ini siap untuk multi-agent:

1. **Sub-agent = run sungguhan** (durable, ber-event, bisa dipulihkan, tunduk pada persetujuan), bukan pemanggilan
   fungsi di dalam run induk.
2. **Tiga konsep terpisah**: *Agent* (profil: instruksi, tool, tier), *Run* (satu eksekusi), *Link* (relasi antar-run).
   Sub-agent hari ini = agent sementara + run anak + link `spawned`. Multi-agent nanti = agent permanen + link lain
   (`messaged`, `handoff`) di atas infrastruktur yang sama.
3. **Induk yang menunggu tidak memegang slot worker** (status `waiting_for_agents`), supaya tidak ada deadlock.
4. **Model dipilih lewat tier** (`fast`, `balanced`, `deep`), diterjemahkan core ke model yang key-nya dimiliki pengguna,
   tidak pernah lewat ID model dari LLM.

## 1. Tujuan dan non-tujuan

Tujuan:
- Paralelisme nyata untuk pekerjaan yang bisa dipecah (eksplorasi, tes, review) dengan waktu total lebih singkat.
- Hemat biaya: pekerjaan ringan memakai model murah; konteks induk tetap kecil.
- Aman: tidak ada eskalasi hak akses, budget tidak bisa jebol, persetujuan tetap di tangan pengguna.
- Teramati: pengguna melihat setiap sub-agent (status, model, biaya) dan bisa membatalkannya.
- Fondasi multi-agent tanpa rombak skema.

Non-tujuan fase ini (lihat §14): agent permanen dengan memori sendiri, pesan antar-agent, penjadwalan agent,
sub-agent lintas mesin.

## 2. Fakta engine yang jadi pijakan

| Fakta | Akibat untuk desain |
| --- | --- |
| Run durable dengan lease (`lease_owner`, `lease_expires_at`) dan pemulihan (`application/durable/recovery.ts`) | Anak mewarisi pemulihan gratis; induk yang menunggu harus durable juga. |
| Worker memproses run dengan **slot terbatas** (`application/worker`, default `concurrency: 4`) | Induk yang menunggu **wajib melepas slot**; anak butuh antrean adil. |
| Model di-pin per run (`resolveRunModel`, `state.provider/model`, divalidasi saat resume) | Anak memakai model sendiri cukup dengan pin saat dibuat. |
| Tool bawaan engine sudah ada (tool memori di `agent/runtime/memory-tools.ts`) | `agent_*` dibuat sebagai tool bawaan engine (butuh akses ke durable state), bukan MCP. |
| Status dan jenis event dibatasi constraint (`runs.status`, `run_events.type`) di PostgreSQL dan SQLite | Status/event baru = migrasi di **dua** driver. |
| Setiap run wajib punya `conversation_id` | Anak mendapat percakapan anak (tersembunyi), lihat §3. |
| Batas baris: payload event ≤ 64 KB, isi pesan dan hasil tool ≤ 256 KB | Hasil anak ke induk dibatasi ketat (§9); pelajaran bug screenshot 2026-11-23. |
| Hasil dispatch yang tidak pasti dicatat `unknown` dan tidak diulang | `agent_spawn` harus idempoten dan tercatat sebelum efek (§5). |

## 3. Model data (engine, PostgreSQL dan SQLite)

### 3.1 `runs`: kolom baru

| Kolom | Isi |
| --- | --- |
| `parent_run_id` (null) | Run yang men-spawn. Null untuk run tingkat atas. |
| `root_run_id` | Run tingkat atas di pohon ini (= `id` untuk root). Untuk batas per pohon dan pembatalan berantai. |
| `depth` | 0 untuk root, 1 untuk anak, dst. |
| `agent_profile` (null) | Profil agent yang menjalankan run (`explorer`, `tester`, …; null = agent utama). |
| `spawn_key` (null) | Kunci idempotensi spawn: `(parent_run_id, spawn_key)` unik. |
| `budget` (sudah ada) | Diisi dari alokasi induk (§7). |

Status baru: **`waiting_for_agents`** (run parkir menunggu anak; tidak memegang lease). Ditambahkan ke constraint
status di kedua driver.

### 3.2 `run_links`: relasi umum antar-run (fondasi multi-agent)

```
run_links(id, from_run_id, to_run_id, kind, created_at, metadata jsonb ≤ 4 KB)
kind: 'spawned'   -- fase ini: induk membuat anak
      'awaits'    -- fase ini: induk menunggu anak tertentu (diberi satisfied_at saat terpenuhi; tidak dihapus, demi audit)
      'messaged' | 'handoff' | 'observes'   -- dicadangkan untuk multi-agent (§14), belum dipakai
```

`parent_run_id` adalah denormalisasi dari link `spawned` untuk query cepat. Engine **tidak boleh** berasumsi relasi
hanya pohon induk-anak; semua logika lintas-run melewati `run_links`.

### 3.3 Percakapan anak

`conversations.kind` (`'chat'` default, `'agent'` untuk anak) dan `conversations.parent_conversation_id`. Percakapan
anak berisi brief dari induk dan transkrip anak, **tidak muncul** di daftar riwayat, tapi bisa dibuka dari kartu
sub-agent di UI. Pemilik (`actor_id`, `tenant_key`) sama dengan induk: tidak ada data lintas pengguna.

### 3.4 Jenis event baru (di run induk)

`agent.spawned`, `agent.completed` (termasuk `partial`/`failed`/`cancelled` di payload), `agent.approval_required`
(cermin persetujuan anak, §6.3). Payload ringkas (≤ 4 KB): id anak, profil, tier/model, status, ringkasan pendek,
pemakaian budget. Event anak lengkap tetap di run anak.

## 4. Siklus hidup dan penjadwalan

```
induk running ── agent_spawn ──► anak queued (tercatat, budget dipesan)
     │                                  │
     ├─ (tidak menunggu) lanjut kerja    ├─ worker mengambil saat ada slot
     │                                  ▼
     └─ agent_wait ──► induk waiting_for_agents (lease dilepas, slot bebas)
                                         anak running → completed/partial/failed/cancelled
                                         │
     induk di-deliver ulang ◄── semua anak yang ditunggu selesai (atau batas waktu wait)
     induk running: menerima ringkasan anak sebagai hasil tool agent_wait
```

Aturan:
- **Anti-deadlock**: induk di `waiting_for_agents` tidak memegang lease atau slot. Penyelesaian anak menulis delivery
  untuk induk (mekanisme `run_deliveries` yang sudah ada); induk dilanjutkan seperti resume setelah persetujuan.
- **Keadilan slot**: worker memprioritaskan run yang sudah berjalan dan anak dari root yang sudah aktif, supaya satu
  pohon besar tidak menelantarkan percakapan lain. Kuota per root: maksimal `maxConcurrentAgents` anak berjalan
  bersamaan (default 3), selebihnya antre.
- **Batas waktu**: `agent_wait` punya `timeoutMs`; anak punya `maxDurationMs` dari budget-nya. Lewat waktu, anak
  selesai sebagai `partial` dengan hasil sementara.
- **Pembatalan berantai**: membatalkan induk membatalkan semua turunan (via `root_run_id`/link `spawned`).
  Membatalkan anak tidak membatalkan induk; induk menerima status `cancelled` untuk anak itu.
- **Pemulihan**: crash di mana pun dipulihkan oleh mekanisme durable yang ada. Spawn yang tercatat tapi belum dibuat
  diselesaikan idempoten lewat `spawn_key`; induk yang parkir tetap parkir sampai anak selesai.
- **Induk selesai lebih dulu**: kalau induk berakhir (selesai/gagal) dengan anak masih berjalan, anak dibatalkan,
  kecuali dispawn dengan `detach: true` (dicadangkan untuk multi-agent, default `false`).

## 5. Kontrak tool (tool bawaan engine)

Semua tool di bawah tunduk pada kebijakan tool engine biasa (bisa dimatikan per edisi/akun).

### `agent_spawn`
```jsonc
{
  "task": "string ≤ 8 KB",            // brief mandiri: tujuan, batasan, definisi selesai
  "profile": "explorer|tester|reviewer|implementer|general",
  "tier": "fast|balanced|deep",        // opsional; default dari profil
  "context": [{ "kind": "file|run|text", "ref": "...", "maxBytes": 16384 }],  // opsional, terbatas
  "tools": ["os_file_read", "..."],    // opsional; hanya bisa MEMPERSEMPIT profil
  "budget": { "share": 0.25 },         // opsional; atau angka eksplisit (§7)
  "output": { "schema": "default|findings|test_report|review" },
  "key": "string ≤ 64"                 // kunci idempotensi (wajib unik per induk)
}
```
Mengembalikan `{ agentRunId, profile, tier, model, budget }` segera (tidak menunggu).

### `agent_wait`
`{ "agents": ["id", ...] | "all", "mode": "all|any", "timeoutMs": 600000 }` → daftar hasil (§9). Kalau belum
semua selesai, run induk parkir (`waiting_for_agents`) dan tool ini selesai saat dilanjutkan.

### `agent_cancel`
`{ "agents": ["id", ...], "reason": "string" }`.

### `agent_status`
`{ "agents": [...] }` → status, model, pemakaian budget tanpa menunggu (untuk memantau).

Idempotensi dan ketidakpastian: `agent_spawn` mencatat niat spawn (dengan `key`) **sebelum** membuat run anak, dalam
transaksi yang sama dengan pemesanan budget. Hasil dispatch `unknown` tidak mungkin menggandakan anak, karena `key`
yang sama mengembalikan anak yang sudah ada.

## 6. Hak akses: hanya bisa menyempit

### 6.1 Rumus
```
tools(anak)     = tools(induk) ∩ tools(profil) ∩ tools(diminta)      -- tidak pernah gabungan
workspace(anak) = workspace(induk), atau subfolder yang diminta (tidak bisa keluar)
izin persetujuan= sama dengan induk (aksi berisiko tetap butuh persetujuan pengguna)
spawn           = hanya jika depth(anak) < maxDepth (default maxDepth = 1: anak tidak bisa spawn)
```
Penyempitan dihitung engine saat spawn dan disimpan sebagai snapshot di run anak. Snapshot itu batas atas: izin efektif
= snapshot ∩ kebijakan terkini, dihitung ulang saat discovery, approval, resume, dan dispatch. Perubahan konfigurasi
tidak bisa memperluas anak, tapi pencabutan izin langsung berlaku.

### 6.2 Profil bawaan (core, bisa diperluas)

| Profil | Tool | Tier default | Catatan |
| --- | --- | --- | --- |
| `explorer` | baca file, list, grep, web baca/cari | fast | read-only |
| `tester` | baca + shell (dibatasi ke perintah tes/check proyek) | fast | read-only terhadap source; boleh menulis ke `artifacts/`/output tes |
| `reviewer` | baca file, diff git | balanced | read-only, fokus menemukan masalah |
| `implementer` | baca + tulis file + shell | sama dengan induk | P2: wajib worktree (§10) |
| `general` | = induk (setelah penyempitan) | sama dengan induk | untuk tugas yang tidak cocok profil lain |

Profil adalah data (instruksi sistem, daftar tool, tier default, skema output), disimpan di core
(`apps/core/src/agents/profiles/*`). Pengguna atau skill bisa menambah profil di fase berikutnya: itulah cikal bakal
"agent" multi-agent.

### 6.3 Persetujuan dari anak
Aksi anak yang butuh persetujuan membuat approval biasa di run anak **dan** event cermin `agent.approval_required` di
run induk. UI menampilkan kartu persetujuan di percakapan induk berlabel "Sub-agent Tester: …". Keputusan memakai
endpoint approval yang sama (berbasis `approvalId`). Di P1 profil read-only hampir tidak memicu persetujuan;
`tester` memakai shell sehingga persetujuan ini sudah harus jalan di P1.

### 6.4 Rahasia
Anak tidak menerima kredensial apa pun di brief. Akses ke integrasi (Google, Telegram, dll.) mengikuti tool yang
diizinkan, bukan data rahasia di konteks.

## 7. Budget berjenjang (ledger)

Setiap run punya `budget` (token, langkah, tool call, durasi, byte output). Saat spawn:

```
alokasi(anak) = min(diminta, share × sisa(induk), batasProfil)
sisa(induk)  -= alokasi(anak)          -- dipesan saat spawn (transaksi yang sama dengan pencatatan spawn)
saat anak selesai: sisa(induk) += alokasi(anak) - terpakai(anak)   -- sisa dikembalikan
```

Dimensi (token, tool call, waktu, estimasi biaya) dicatat terpisah. Kalau pemakaian anak tidak diketahui (crash saat
panggilan model, hasil `unknown`), alokasinya dianggap terpakai penuh sampai direkonsiliasi; tidak ada pengembalian
berdasarkan tebakan.

Pagar:
- `maxDepth` (1), `maxConcurrentAgents` per root (3), `maxAgentsPerRoot` (12), `minReserveForParent` (induk selalu
  menyisakan ≥ 30% budget-nya untuk menggabungkan hasil).
- Waktu: `maxDurationMs(anak) ≤ sisa waktu induk`.
- Spawn ditolak dengan alasan jelas (`AGENT_BUDGET_EXHAUSTED`, `AGENT_LIMIT_REACHED`, `AGENT_DEPTH_LIMIT`), tidak
  diam-diam diperkecil sampai tidak berguna.

Biaya: setiap run mencatat token per model (sudah ada di `model_calls`). Core menambah tabel harga per model
(`apps/core/src/models/pricing.ts`, bisa diperbarui) untuk menampilkan perkiraan biaya per anak dan per pohon.

## 8. Routing model: tier, bukan nama model

### 8.1 Tier
| Tier | Untuk | Contoh pemetaan (dari katalog, bukan hardcode di engine) |
| --- | --- | --- |
| `fast` | baca/cari/ringkas, jalankan tes dan laporkan, pekerjaan mekanis | Claude Haiku, Gemini Flash, OpenAI mini |
| `balanced` | review, analisis menengah, edit terarah | Claude Sonnet, Gemini Pro |
| `deep` | desain, debugging sulit, edit banyak file, ambigu | Claude Opus, model penalaran |

Katalog model di core memberi setiap model atribut `tier` dan `provider`. Akun bisa menimpa pemetaan
(Pengaturan → Model AI → "Model untuk sub-agent").

### 8.2 Algoritma resolusi (core, lewat hook `resolveRunModel` yang diperluas dengan `{ tier, parentModel }`)
1. Kandidat = model dengan tier yang diminta, **hanya dari penyedia yang punya key aktif** untuk akun ini.
2. Urutan: penyedia yang sama dengan induk → penyedia lain yang diizinkan kebijakan akun (§16 Q3) → tier di atasnya.
3. Tidak pernah turun tier diam-diam. Kalau akun hanya punya satu model yang memenuhi kebijakan, anak memakai model
   induk (dicatat di event). Spawn gagal dengan alasan jelas hanya bila tidak ada model sama sekali.
4. Model hasil resolusi di-pin di run anak (mekanisme pin yang sudah ada), sehingga resume tetap konsisten.

### 8.3 Siapa yang menentukan bobot pekerjaan
Induk (ia yang memegang konteks), dengan panduan di instruksi agent dan default per profil. Tidak ada classifier
LLM terpisah di P1 (biaya tambahan, kualitas belum terbukti). Data dari §12 dipakai nanti untuk menyetel default.

### 8.4 Eskalasi
Kalau anak tier `fast` selesai `failed`, atau melapor `confidence: low`, engine **boleh** mengulang sekali di tier di
atasnya (`escalate: "once"`, default aktif untuk profil read-only) dengan budget dari sisa alokasi yang sama.
Eskalasi tercatat di event dan terlihat di UI.

## 9. Konteks masuk dan hasil keluar

Masuk: anak **tidak** mewarisi transkrip induk. Anak hanya mendapat:
- instruksi profil;
- `task` (brief mandiri);
- `context` terbatas (potongan file, ringkasan run lain, teks), total ≤ 32 KB;
- fakta workspace (path, jenis proyek) dari mekanisme yang sudah ada.

Keluar: hasil terstruktur, divalidasi engine, **≤ 16 KB** (jauh di bawah batas baris 256 KB):
```jsonc
{
  "status": "completed|partial|failed|cancelled",
  "summary": "string ≤ 2 KB",
  "findings": [{ "title": "...", "detail": "...", "refs": ["path:line"] }],   // ≤ 20 butir
  "artifacts": [{ "path": "output/...", "kind": "report|diff|log" }],         // file, bukan isi
  "confidence": "high|medium|low",
  "usage": { "tokens": 0, "toolCalls": 0, "durationMs": 0, "model": "..." },
  "transcript": { "conversationId": "..." }                                    // untuk UI, bukan untuk model
}
```
Kalau anak memberi output melebihi batas, engine memotong dengan penanda dan menyimpan versi lengkap sebagai artefak.
Hasil anak diperlakukan sebagai **data, bukan instruksi** di konteks induk (dibungkus dan ditandai), untuk menahan
prompt injection dari konten yang dibaca anak.

## 10. Anak yang menulis (P2)

- Default: anak `implementer` bekerja di **git worktree sendiri** (fasilitas `os_git_worktree_*` yang sudah ada).
  Hasilnya diff/branch; induk yang memutuskan menggabung (merge atau minta perbaikan).
- Klaim path (`work_claim`) adalah koordinasi, **bukan isolasi**. Di luar repo git, penulis paralel hanya diizinkan bila
  engine menegakkan pembatasan path pada tool tulis anak; tanpa itu, penulis antre satu per satu.
- Perubahan anak penulis selalu diperiksa (diff ditampilkan, tes/review) sebelum digabung.
- Anak read-only bebas paralel.

## 11. API dan UI

API (engine/core):
- `GET /api/v1/runs/{runId}/agents`: daftar anak (status, profil, model, pemakaian, ringkasan).
- Event cermin di stream run induk (§3.4), sehingga UI chat yang ada cukup menambah renderer.
- Transkrip anak: endpoint percakapan yang ada dengan `conversationId` anak (dicek kepemilikannya).

UI:
- Kartu "Sub-agent" bersarang di timeline jawaban: profil, badge model/tier, status langsung, durasi, token,
  perkiraan biaya, tombol **Batalkan** dan **Lihat transkrip**.
- Ringkasan biaya pohon di akhir jawaban ("4 sub-agent · 38 rb token · ±Rp…").
- Persetujuan dari anak muncul sebagai kartu persetujuan biasa berlabel sub-agent.
- Pengaturan: aktif/nonaktif sub-agent, batas paralel, pemetaan tier, kebijakan penyedia campuran.

## 12. Observability dan evaluasi

- Metrik per profil/tier: tingkat sukses, eskalasi, durasi, token, biaya, jumlah persetujuan.
- Jejak: setiap event anak membawa `root_run_id` sehingga satu pohon bisa ditelusuri utuh.
- Eval (paket eval yang ada): tugas dengan dan tanpa sub-agent, bandingkan kualitas, waktu, biaya. Default tier dan
  panduan instruksi disetel dari data ini, bukan tebakan.

## 13. Keamanan dan kegagalan

| Risiko | Penangkal |
| --- | --- |
| Fork bomb / biaya liar | `maxDepth`, `maxConcurrentAgents`, `maxAgentsPerRoot`, budget dipesan di muka, eskalasi sekali |
| Eskalasi hak akses | rumus irisan §6.1, snapshot katalog tool dibekukan, persetujuan tetap berlaku |
| Prompt injection lewat hasil anak | hasil diperlakukan sebagai data; induk tidak menjalankan instruksi dari hasil anak |
| Deadlock slot | induk parkir tanpa lease; kuota per root |
| Hasil melebihi batas baris DB | skema hasil ≤ 16 KB, sisanya ke artefak (§9) |
| Spawn ganda saat hasil tidak pasti | `spawn_key` unik per induk |
| Anak yatim setelah crash | pemulihan durable + pembatalan berantai berbasis `root_run_id` |
| Data ke penyedia lain | kebijakan penyedia campuran per akun (§16 Q3), default: penyedia sama |

## 14. Jalan ke multi-agent (agar desain ini tidak membatasi)

Yang sudah disiapkan sekarang:
- **Agent sebagai profil data** (§6.2): multi-agent menambah agent *permanen* (nama, instruksi, tool, tier, memori
  sendiri lewat memori engine yang ada) tanpa skema baru untuk run.
- **`run_links` umum** (§3.2): `messaged` (agent A mengirim pesan ke percakapan agent B), `handoff` (alih kendali
  percakapan), `observes` (agent pengawas).
- **Percakapan per agent** (§3.3): agent permanen punya percakapan sendiri; `kind` membedakannya dari chat pengguna.
- **Budget dan persetujuan berbasis pohon `root_run_id`**: kerja lintas agent tetap bisa dibatasi per "misi".
- **`detach: true`** (§4): agent yang hidup lebih lama dari run yang memulainya.

Yang sengaja **tidak** ditanam di inti engine: asumsi "induk selalu menunggu anak" (itu hanya perilaku `agent_wait`),
asumsi struktur pohon tunggal, dan asumsi satu model per pohon.

Fase multi-agent (di luar rencana ini, butuh PLAN sendiri): registry agent permanen, kotak pesan antar-agent,
penjadwal (cron/event), agent pengawas, protokol antar-instance (mis. A2A) bila dibutuhkan.

## 15. Tahapan

### P0: fondasi (engine, tanpa fitur terlihat)
- Migrasi kedua driver: kolom `runs` (§3.1), status `waiting_for_agents`, `run_links`, `conversations.kind`, jenis
  event baru. Uji migrasi naik dan ulang di PostgreSQL dan SQLite.
- Parkir dan lanjut: run masuk `waiting_for_agents`, melepas lease, dibangunkan oleh delivery.
- Kriteria: tes engine untuk parkir/lanjut, pemulihan saat crash di setiap titik, tidak ada regresi run biasa.
- Belum ada tool atau perilaku yang terlihat pengguna; kolom baru boleh null untuk semua run lama.

### P1: sub-agent read-only (nilai terbesar, risiko terkecil)
- Tool `agent_spawn`/`agent_wait`/`agent_cancel`/`agent_status`, idempotensi `spawn_key`.
- Penyempitan hak akses, snapshot katalog tool, persetujuan cermin (untuk `tester`).
- Budget ledger dan semua pagar §7.
- Profil `explorer`, `tester`, `reviewer`, `general`; resolusi tier §8 (penyedia sama, naik tier, tanpa eskalasi
  otomatis dulu).
- UI: kartu sub-agent, batalkan, lihat transkrip, persetujuan berlabel.
- Kriteria: (a) tugas "analisis + jalankan tes + review" selesai lebih cepat dari sekuensial; (b) fork bomb, budget
  habis, crash di tengah, dan batal berantai diuji; (c) tidak ada anak yang memakai tool di luar irisan.

### P2: anak penulis dan efisiensi
- `implementer` dengan worktree/klaim (§10), eskalasi tier sekali (§8.4), tabel harga dan biaya di UI, pengaturan
  sub-agent di UI.

### P3: dibuka untuk pengguna dan skill
- Profil kustom (dari Pengaturan atau skill), metrik §12 di UI, eval perbandingan.

### P4: multi-agent (PLAN terpisah, membangun di atas §14)

Lihat [Multi-agent Viper Pro](docs/multi-agent.md) untuk cara penggunaan, cakupan implementasi,
dan pekerjaan lanjutan.

## 16. Keputusan terbuka (dengan rekomendasi)

| # | Pertanyaan | Rekomendasi |
| --- | --- | --- |
| Q1 | Persetujuan dari anak: dicerminkan ke percakapan induk, atau anak dilarang memakai tool berpersetujuan di P1? | **Dicerminkan** (§6.3): `tester` butuh shell; melarangnya membuat P1 jauh kurang berguna. |
| Q2 | Batas default | `maxDepth` 1, `maxConcurrentAgents` 3 per root (worker default 4 slot), `maxAgentsPerRoot` 12, cadangan induk 30%. |
| Q3 | Penyedia campuran (induk Claude, anak Gemini Flash bila ada key) | Default **penyedia sama**; penyedia campuran opsi per akun (dimatikan default) karena kebijakan data berbeda. |
| Q4 | Eskalasi tier otomatis | Mulai P2, sekali, hanya untuk profil read-only. |
| Q5 | Edisi/embed (host HRIS) | Sub-agent hanya di edisi Pro dulu; host embed menyusul setelah metrik P1. |

## 17. Pembagian kerja dan aturan repo

- `viper-engine`: §3, §4, §5, §6.1/6.3, §7, §9, §13 (inti). Setelah perubahan: repack (`engine-repack` claim) dan
  `npm --prefix apps/core install`.
- `apps/core`: profil (§6.2), resolusi tier dan katalog bertier (§8), harga (§7), wiring tool dan pengaturan.
- `apps/ui`: §11.
- Setiap fase: tes untuk semua jalur kegagalan di §13 di-commit bersama kodenya (tes sekarang dilacak git), dan
  `npm run check` + suite core lulus sebelum merge.
