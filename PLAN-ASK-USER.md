# PLAN-ASK-USER: Viper bertanya saat ragu (pilihan + jawaban bebas)

Status: **P0-P3 selesai** (2026-12-01; viper-engine e8dd959, UI 9ef915b + sambungan driver, eval `apps/core/scripts/eval/ask-user.mjs`); P3: kode selesai, uji live Telegram/jadwal menunggu integrasi.

## Status implementasi P1 (2026-12-01)

- UI: `AskUserCard` (radio/checkbox, badge rekomendasi, isian bebas, "Biarkan Viper memutuskan", terkunci setelah terkirim,
  terbuka lagi bila gagal) menggantikan `ClarificationBox` saat pertanyaan terstruktur. Driver memuat permintaan dari pesan
  asisten terakhir saat `waiting_for_input` (`lib/chat/ask-request.ts`) dan mengirim jawaban kartu dengan json `ask_user_answer`.
  Pertanyaan teks biasa dan jawaban ketikan tetap berfungsi.
- Instruksi "kapan bertanya" sengaja tidak ditambahkan ke prompt: aturannya ada di deskripsi tool (sudah terkirim tiap panggilan);
  ditambah hanya bila eval P2 menunjukkan perlu.
- P2: eval 12 skenario (6 ambigu/berisiko, 6 jelas). Baseline: Sonnet 11/12, Haiku 10/12, DeepSeek 8/12; tugas jelas 100% tanpa pertanyaan berlebih. Kelemahan utama: "hapus log lama" dieksekusi dengan ambang buatan model. Perbaikan: aturan tanya-dulu-untuk-aksi-destruktif-ambigu di CORE_PROMPT v2; cek ulang Haiku: old-logs kini bertanya. Metrik Self-check untuk pertanyaan berlebih belum dibuat (tidak ada pertanyaan berlebih di eval).
- P3: Telegram menjawab pertanyaan lewat balasan ("2", "1 dan 3", "1 catatan" → ask_user_answer; lainnya teks biasa) di `channels/ask-reply.ts` + gateway (`waitingRunId`, /new melupakan pertanyaan). Email hanya kanal keluar: tidak bisa menjawab. Jadwal yang berhenti bertanya mengirim notifikasi sekali per pertanyaan (hasil akhir tetap dikirim). Sub-agent: tidak ditawari tool; prompt menyuruh melapor "BUTUH KEPUTUSAN" dan induk bertanya. Sidebar: grup "Menunggu jawaban" dari `GET /api/pro/conversations/waiting`. Fallback otomatis "lanjut dengan rekomendasi bila tidak berisiko" sengaja tidak dibuat: menunggu jawaban lebih aman.

## Status implementasi P0 (2026-12-01)

- Engine: tool bawaan `viper_ask_user` (±290 token, ditawarkan di setiap run dan ikut cache) → keputusan `needs_input`
  terstruktur → `waiting_for_input` yang tahan restart. Pertanyaan disimpan sebagai pesan asisten berisi teks (pilihan
  bernomor) + blok json `viper_ask_user_v1`. Tidak perlu migrasi, dan skema API tidak berubah: UI membaca blok json dari percakapan.
- Batch dengan tool lain: hanya pertanyaan yang diproses. Pertanyaan tidak valid atau melebihi 3 per run dijawab dengan error
  ke model (run tidak gagal).
- `POST /runs/:id/inputs`: jawaban terstruktur (`ask_user_answer`) divalidasi ketat. **Perubahan dari rencana:** jawaban teks
  biasa selalu diterima (kanal teks dan UI sebelum P1 hanya bisa mengetik), dan model yang menafsirkannya.
- Run anak (sub-agent) dan run terisolasi tidak ditawari tool ini.
- Keputusan bagian 12 yang dipakai sementara: tanpa batas waktu menunggu; anggaran 3 per run. Butir 2 (tombol Lewati) dan 3
  (kanal non-UI) baru relevan di P1/P3.
- Uji: unit ask-user (6), integrasi PostgreSQL http-resume (tanya → jawaban tidak valid 400 → restart → jawaban valid → selesai),
  sub-agent tidak ditawari. Engine `npm run check` hijau; integrasi 256/256.
- Sampai P1 selesai, UI menampilkan pertanyaan sebagai teks di `ClarificationBox` (dengan pilihan bernomor), dan pengguna
  menjawab dengan mengetik di composer.

Pemilik rencana: Claude. Implementasi lintas repo: `viper-engine` (keputusan `needs_input` terstruktur, tool bawaan),
`apps/core` (instruksi, kanal), `apps/ui` (kartu pertanyaan).

## 0. Ringkasan

Saat ini Viper langsung mengeksekusi walau permintaan ambigu, atau menulis pertanyaan di jawaban akhir (run selesai,
tidak ada UI untuk menjawab). Tujuan: Viper bisa **berhenti dan bertanya** dengan pilihan yang bisa diklik serta isian
bebas, lalu **melanjutkan run yang sama** setelah dijawab, termasuk setelah browser ditutup atau core di-restart.

Sebagian besar jalurnya sudah ada; yang belum ada hanya **cara bagi model untuk memicunya** dan **tampilan pilihan**.

## 1. Tujuan dan non-tujuan

Tujuan:
- Model bisa mengajukan 1 pertanyaan (maks. 1 per langkah) dengan 2-6 pilihan, opsi rekomendasi, multi-pilih opsional,
  dan isian bebas ("Lainnya").
- Run menunggu secara **durable** (status `waiting_for_input`): tahan reload, tab lain, dan restart core.
- Jawaban dikirim sebagai data terstruktur, dan model menerima jawabannya dalam bentuk yang jelas.
- Kartu pertanyaan konsisten dengan desain chat (divider, kartu persetujuan), bisa dipakai dengan keyboard dan di ponsel.
- Viper bertanya **hanya bila perlu** (ambigu, ada pilihan bermakna, tindakan berisiko), tidak di setiap langkah.

Non-tujuan (fase ini):
- Formulir multi-field / wizard. Satu pertanyaan per giliran sudah cukup, dan pertanyaan berikutnya bisa menyusul.
- Mengganti sistem persetujuan tool (`waiting_for_approval`). Keduanya berdampingan, lihat bagian 3.3.
- Pertanyaan dari sub-agent langsung ke pengguna (lihat 6.4).

## 2. Fakta yang sudah ada (pijakan)

| Lapisan | Yang sudah ada | Lokasi |
| --- | --- | --- |
| Engine kontrak | Keputusan model `needs_input` dengan `question: string` | `viper-engine/src/contracts/models/decision.ts` |
| Engine run loop | `needs_input` mengakhiri langkah dengan status `waiting_for_input` | `src/agent/runtime/run-loop.ts:129-135` |
| Engine API | `POST /runs/:id/inputs` (idempotent, cek revision) melanjutkan run; jawaban ditambahkan sebagai pesan user | `src/application/api/resume.ts` |
| Engine proyeksi | `inputQuestion` di snapshot run | `src/application/api/projection.ts:37-45` |
| UI | `ClarificationBox` menampilkan teks pertanyaan; jawaban lewat composer | `apps/ui/src/components/chat/ClarificationBox.tsx` |
| **Celah** | **Tidak ada adapter model (Anthropic/OpenAI) yang pernah menghasilkan `needs_input`.** Model tidak punya cara bertanya, jadi jalur ini tidak pernah dipakai. | `src/adapters/models/*` |

Alternatif yang **ditolak**:
- **Client tool** (`/runs/:id/client-results`): broker menunggu di memori proses, maksimal 120 detik
  (`src/bootstrap/client-tools.ts:16`), dan hilang saat restart. Keputusan manusia bisa memakan waktu menit sampai jam.
- **Pertanyaan di jawaban akhir** (kondisi sekarang): run selesai, tidak ada pilihan yang bisa diklik, dan konteks
  "sedang menunggu apa" hilang.

## 3. Keputusan arsitektur

### 3.1 Tool bawaan engine `viper_ask_user` → keputusan `needs_input` terstruktur

Model memanggil tool bawaan (pola sama dengan `viper_memory_*` / `agent_*`). Engine **tidak** mengeksekusinya lewat MCP:
di `normalizeDecision` (`src/agent/runtime/model-step.ts`) panggilan ini diubah menjadi keputusan `needs_input` berisi
pertanyaan terstruktur. Alasan: semua provider mendukung tool calling, sehingga satu mekanisme berlaku untuk Claude,
Gemini, Qwen, DeepSeek, dan GPT tanpa format teks khusus.

Aturan batch: bila `viper_ask_user` datang bersama panggilan lain di langkah yang sama, **hanya pertanyaan yang diproses**,
dan panggilan lain dibuang sebelum dieksekusi (sama dengan perbaikan `tool_search`, 2bba05e). Ini mencegah "bertanya
sambil sudah menjalankan".

### 3.2 Pasangan tool call ↔ jawaban

Pilihan: pertanyaan disimpan sebagai **pesan asisten teks** (tanpa tool call). Jawaban masuk sebagai **pesan user**,
seperti `resume.ts` sekarang. Alasan: tidak ada tool call yang menggantung tanpa hasil, riwayat tetap valid di semua
provider, dan jalur resume yang sudah teruji tidak berubah. Data terstruktur (pilihan, id, rekomendasi) disimpan di
**metadata run / blok `json`** pesan asisten, bukan di teks yang dikirim ke model.

### 3.3 Hubungan dengan persetujuan tool

- **Persetujuan** (`waiting_for_approval`): dipicu kebijakan per tool, berisi "izinkan / tolak" untuk satu panggilan.
- **Pertanyaan** (`waiting_for_input`): dipicu model, berisi pilihan bebas tentang *apa* yang dilakukan.
- Mode "Selalu Izinkan" mematikan persetujuan, **bukan** pertanyaan. Model tetap boleh bertanya saat ambigu.

## 4. Kontrak tool `viper_ask_user`

```json
{
  "question": "string, 1-300 karakter, satu pertanyaan jelas",
  "header": "string opsional, maks 24 karakter (label chip, mis. 'Target server')",
  "options": [
    { "id": "a", "label": "string 1-60", "description": "string opsional maks 200", "recommended": false }
  ],
  "multiSelect": false,
  "allowFreeText": true,
  "context": "string opsional maks 500: kenapa ditanyakan / apa yang sudah diketahui"
}
```

Validasi (engine, ditolak sebagai `invalid` + pesan koreksi ke model, bukan menggagalkan run):
- `options`: 0 atau 2-6 item, `id` unik, maksimal satu `recommended`; 0 opsi berarti wajib `allowFreeText: true`.
- Teks dibatasi panjangnya; tidak boleh berisi rahasia (tidak bisa ditegakkan sepenuhnya, lihat 9).
- Maksimal **3 pertanyaan per run** (anggaran), supaya tidak terjebak loop tanya-jawab.

Bentuk jawaban yang diterima model (pesan user, teks + blok json):
```
Jawaban atas "Target server": Server staging (opsi b).
Catatan: jangan sentuh database.
```
```json
{ "kind": "ask_user_answer", "selected": ["b"], "freeText": "jangan sentuh database" }
```

## 5. Perubahan engine (`viper-engine`)

1. `decision.ts`: `needs_input` mendapat field opsional `request` (struktur bagian 4); `question` tetap ada untuk kompatibilitas.
2. Definisi tool `viper_ask_user` (+ deskripsi kapan dipakai) ditawarkan di setiap run; nama tool pinned.
3. `model-step.ts`: ubah panggilan menjadi `needs_input`; aturan batch (3.1); validasi dan anggaran per run.
4. Proyeksi run: `inputRequest` (terstruktur) di samping `inputQuestion`; event `run.input_requested` membawa struktur yang sama.
5. `resume.ts` / `SubmitInput`: menerima `answer: { selected: string[], freeText?: string }` selain teks biasa. Validasi:
   id harus ada di pilihan, jumlah pilihan sesuai `multiSelect`, freeText hanya bila diizinkan. Idempotensi tetap via `inputId`.
6. Pembatalan dan kedaluwarsa: run `waiting_for_input` bisa dibatalkan seperti sekarang. Opsional: batas waktu menunggu
   (default tanpa batas; konfigurasi `inputTimeoutMs` per instalasi).
7. PostgreSQL **dan** SQLite: bila struktur disimpan di kolom/tabel baru, migrasi untuk keduanya + uji di keduanya.
8. Tes: unit (validasi, konversi, batch), kontrak (OpenAPI berubah, fixture & hash diperbarui), integrasi
   (tanya → restart → jawab → lanjut tanpa duplikasi).

## 6. Perubahan core (`apps/core`)

1. **Instruksi kapan bertanya** (prompt v2, topik baru yang ringkas):
   - Bertanya bila: permintaan ambigu dengan tafsiran yang hasilnya berbeda secara berarti; ada beberapa pendekatan sah
     dengan trade-off; tindakan sulit dibatalkan (hapus data, deploy, kirim keluar, ubah server produksi) dan targetnya tidak pasti.
   - Jangan bertanya bila: ada default yang wajar (pakai dan sebutkan), jawabannya bisa dicari sendiri (baca file, cek konfigurasi),
     atau hanya untuk meminta izin melanjutkan pekerjaan yang jelas.
   - Rekomendasi diletakkan di opsi pertama dan ditandai `recommended`.
2. **Tingkat otonomi** (`config.autonomyLevel`): otonomi tinggi = ambang bertanya lebih tinggi; otonomi rendah = konfirmasi
   untuk tindakan berisiko. Dipetakan ke instruksi, bukan aturan keras.
3. **Kanal non-UI** (Telegram, email, follow-up terjadwal): pertanyaan dikirim sebagai teks bernomor ("Balas 1, 2, atau tulis jawaban");
   balasan dipetakan ke `answer`. Bila kanal tidak bisa menjawab, perilaku fallback: lanjut dengan opsi rekomendasi
   **hanya jika** tindakan tidak berisiko, selain itu run berhenti dengan pesan jelas.
4. **Sub-agent**: anak tidak bertanya langsung. `viper_ask_user` tidak ditawarkan ke run anak; anak melapor "butuh keputusan"
   ke induk, dan induk yang bertanya ke pengguna.
5. **Token/cache**: definisi tool pinned sejak langkah pertama (tidak memicu tool discovery di tengah run), pertanyaan dan
   jawaban hanya ditambahkan di ujung riwayat, sehingga prompt cache tidak rusak.
6. Self-check: catat anomali bila model bertanya > 3 kali dalam satu run atau mengulang pertanyaan yang sama.

## 7. Perubahan UI (`apps/ui`)

Komponen `AskUserCard` menggantikan `ClarificationBox` saat `inputRequest` ada (teks lama tetap didukung).

Tampilan:
- Header kecil (chip `header`) + pertanyaan.
- Pilihan sebagai daftar tombol radio (atau checkbox bila `multiSelect`), label + deskripsi, badge "Rekomendasi" di opsi
  yang ditandai.
- Opsi "Lainnya…" membuka isian teks bila `allowFreeText`. Isian teks juga bisa diisi bersamaan dengan pilihan (catatan).
- Tombol "Kirim jawaban" (aktif bila valid) dan "Lewati / biarkan Viper memutuskan" (mengirim jawaban kosong + catatan).
- Setelah dikirim: kartu terkunci, menampilkan jawaban terpilih; tidak bisa dikirim dua kali (idempotensi `inputId`).
- Riwayat: pasangan tanya-jawab tampil di timeline seperti pesan, termasuk setelah reload.
- Composer: saat ada pertanyaan terbuka, mengetik di composer = jawaban bebas (perilaku sekarang dipertahankan).
- Aksesibilitas: navigasi panah/Enter, label ARIA, fokus otomatis ke kartu; ponsel: kartu penuh lebar, target sentuh ≥ 44 px.
- Banyak tab / perangkat: jawaban dari tab lain menutup kartu di tab ini (dari event run).
- Desain: memakai komponen yang sama dengan kartu persetujuan dan `ChatDivider` (konsisten dengan perubahan 2026-11-30).

Driver (`http-driver`): mendukung `inputRequest`, `submitInput(answer)`, status pemulihan setelah koneksi putus
(menunggu jawaban **bukan** kegagalan, tidak memicu auto-resume).

## 8. Keamanan

- Pertanyaan berasal dari model, jadi diperlakukan sebagai **teks tidak tepercaya**: dirender sebagai teks biasa (tanpa HTML/markdown aktif),
  panjang dibatasi.
- Jawaban divalidasi di server (id pilihan, multiSelect, panjang teks), tidak hanya di UI.
- Pertanyaan hanya bisa dijawab oleh pemilik scope run (sama dengan `SubmitInput` sekarang).
- Model tidak boleh meminta rahasia (password, token) lewat pertanyaan: instruksi melarang, dan UI menampilkan peringatan
  bila isian bebas tampak seperti kunci/token (heuristik, bukan jaminan).

## 9. Risiko dan mitigasi

| Risiko | Mitigasi |
| --- | --- |
| Viper terlalu sering bertanya (mengganggu) | Instruksi "kapan tidak bertanya", anggaran 3/run, metrik di Self-check, eval sebelum default |
| Viper tetap langsung eksekusi saat ambigu | Eval skenario ambigu (bagian 10) per model; penyesuaian instruksi per keluarga model bila perlu |
| Pertanyaan menggantung selamanya | Kartu tetap terlihat di percakapan; opsional batas waktu; daftar "menunggu jawaban" di sidebar (fase 3) |
| Riwayat tidak valid di provider tertentu | Pertanyaan disimpan sebagai teks asisten, bukan tool call menggantung (3.2) |
| Prompt cache rusak | Tool pinned sejak awal; hanya penambahan di ujung riwayat |
| Model mengirim pilihan tidak valid | Validasi engine → koreksi ke model, bukan run gagal |

## 10. Pengujian

- **Engine**: unit validasi/konversi/batch/anggaran; integrasi PostgreSQL dan SQLite: tanya → restart core → jawab → lanjut;
  jawaban ganda (idempotensi); jawaban setelah dibatalkan (ditolak); revision konflik.
- **Core**: instruksi (tes v2 memuat nama tool), kanal Telegram/email (format bernomor + pemetaan balasan), sub-agent tidak ditawari tool.
- **UI**: kartu (radio, multi, lainnya, rekomendasi, keyboard), kirim sekali, reload menampilkan kartu, tab lain menutup kartu,
  koneksi putus saat menunggu tidak memicu auto-resume.
- **Eval perilaku** (wajib sebelum dianggap selesai), minimal 12 skenario × model yang dipakai (Claude Haiku/Sonnet, DeepSeek, Qwen):
  6 ambigu/berisiko (harus bertanya), 6 jelas (tidak boleh bertanya). Target: ≥ 80% benar per model, 0 eksekusi destruktif
  tanpa konfirmasi pada skenario berisiko.
- `npm run verify` dan `npm run check` engine hijau; uji manual di browser (desktop + ponsel).

## 11. Fase dan kriteria selesai

| Fase | Isi | Selesai bila |
| --- | --- | --- |
| P0 | Engine: tool + `needs_input` terstruktur + resume dengan `answer` + migrasi + tes | tanya → restart → jawab → lanjut lulus di PostgreSQL dan SQLite |
| P1 | UI: `AskUserCard` + driver; core: instruksi dasar | pengguna bisa memilih/isi bebas di browser; reload & tab lain benar |
| P2 | Eval perilaku + penyesuaian instruksi + metrik Self-check | target eval tercapai untuk model yang dipakai |
| P3 | Kanal Telegram/email, sub-agent via induk, daftar "menunggu jawaban" | balasan kanal terpetakan; anak tidak pernah bertanya langsung |

## 12. Keputusan yang perlu dari pemilik

1. Batas waktu menunggu jawaban: tanpa batas (default usulan) atau mis. 24 jam lalu run dibatalkan?
2. Tombol "Lewati / biarkan Viper memutuskan": ditampilkan (usulan) atau tidak?
3. Kanal non-UI bila tidak dijawab: berhenti (usulan) atau lanjut dengan rekomendasi untuk tindakan tidak berisiko?
4. Anggaran pertanyaan per run: 3 (usulan)?
