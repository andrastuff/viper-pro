# PLAN: Scheduler Viper (jadwal berulang, reminder, laporan terjadwal)

Status: **Scheduler sekali/berulang, kontrol jadwal, dan jalur pengiriman terjadwal diimplementasikan.** Pengiriman ke akun Telegram dan SMTP asli serta uji native macOS/Linux masih perlu konfirmasi lingkungan.
Task progress: `viper-pro/scheduler-plan`
Dibuat: 2026-12-03

## 1. Latar belakang dan batasan saat ini

- `schedule_followup` hanya menjadwalkan **satu kali** (`at` atau `delayMinutes`), maksimal 7 hari ke depan.
- Batas: 10 follow-up tertunda sekaligus, maksimal 3 follow-up berantai.
- Follow-up lama adalah lanjutan terbatas di percakapan yang sama. Scheduler baru menambah jadwal yang disetujui pengguna dalam percakapan itu.

Kebutuhan:
- Reminder (pengingat) sekali atau berulang.
- Laporan berkala, misalnya research lalu kirim setiap pagi jam 05.
- Pengiriman ke chat ini, Telegram, atau email.

## 2. Tahap 0: Perbaikan kecil yang segera

### 2.1 `schedule_cancel` (dan alias `schedule_delete`)
- Input: `id` (ID follow-up atau jadwal).
- Hanya pemilik yang bisa membatalkan.
- Idempotent: membatalkan item yang sudah batal atau sudah jalan tidak error, cukup mengembalikan status saat ini.
- Status yang bisa dibatalkan: `pending`. Item `started` tidak bisa dibatalkan, hanya dilaporkan.
- Kasus nyata: follow-up `e3c37d78-6128-4b23-a172-9c3ec888daeb` (05 Des 2026 01:00 WIB) harus bisa dibatalkan dengan tool ini.

### 2.2 `schedule_list` untuk follow-up
- Menampilkan status, `dueAt`, dan `chainDepth` per item. Sudah ada sebagian lewat `schedule_list`; perlu dipastikan konsisten dengan tool baru.

## 3. Tahap 1: Scheduler berulang (chat)

### 3.1 Model data (tabel `schedules`)
| Kolom | Keterangan |
|---|---|
| `id` | UUID |
| `owner_id` | pemilik; semua query difilter per pemilik |
| `kind` | `once` atau `recurring` |
| `cron` | ekspresi cron 5 field (untuk `recurring`) |
| `run_at` | waktu UTC (untuk `once`) |
| `timezone` | IANA, default zona waktu OS tempat Core berjalan saat jadwal dibuat. Nilai disimpan bersama jadwal |
| `prompt` | isi tugas (dibatasi panjangnya) |
| `target` | `chat`, `telegram`, atau `email`. Untuk Telegram/email, simpan `recipient` yang disetujui |
| `conversation_id` | percakapan tujuan untuk target `chat` |
| `status` | `active`, `paused`, `cancelled`, `done` |
| `next_run_at` | UTC, dihitung ulang setelah setiap run |
| `last_run_at`, `last_status`, `last_error` | jejak eksekusi |
| `max_tokens_per_run` | batas biaya per run |
| `created_by`, `created_at`, `approved_at` | audit dan persetujuan |

Tabel `schedule_runs` menautkan kejadian terjadwal ke entri follow-up dan menyimpan status pengiriman. Riwayat run, waktu mulai, status, dan token diambil dari entri follow-up dan ledger engine.

### 3.2 Loop di core
- Berjalan periodik (misalnya tiap 30 detik), memilih `status='active' AND next_run_at <= now`.
- Klaim dengan transaksi agar tidak dobel jalan saat ada beberapa proses.
- Jalankan prompt sebagai run di percakapan target, lalu hitung `next_run_at` dari cron.
- Tidak menjalankan ulang job yang terlewat secara beruntun. Setelah restart, cukup satu run untuk setiap jadwal yang terlewat, lalu lanjut ke jadwal berikutnya.
- Jadwal tetap ada setelah core di-restart (disimpan di database).

### 3.3 Tool
- `schedule_create({ kind, cron | runAt, timezone?, prompt, target?, recipient?, maxTokensPerRun? })` → kartu persetujuan tool. Setelah disetujui, jadwal disimpan sebagai `active`.
- `schedule_list({ status? })`
- `schedule_pause({ id })`, `schedule_resume({ id })`
- `schedule_cancel({ id })`
- `schedule_set_enabled({ enabled })` menjeda atau mengaktifkan kembali seluruh jadwal persisten dalam lingkup akun.

### 3.4 Keamanan dan persetujuan
- Jadwal baru disetujui sekali melalui kartu persetujuan tool bawaan. Persetujuan mengikat argumen jadwal. Tool yang dipanggil pada setiap run tetap mengikuti kebijakannya sendiri.
- Pengiriman keluar (Telegram, email) selalu tercatat di log run.
- Hasil dari web (research) diperlakukan sebagai data tak tepercaya, bukan instruksi.
- Kill switch per akun untuk menghentikan seluruh dispatch jadwal persisten, dan `pause` per jadwal. Run yang sudah diterima engine mengikuti kontrol run biasa.
- Maksimal 10 jadwal aktif atau dijeda per pemilik. Default 2,5 juta token per run dengan pilihan 5 atau 10 juta, mengikuti plafon engine. Run dari jadwal persisten tidak bisa membuat jadwal atau follow-up lagi.
- Prompt jadwal tidak boleh memberi izin baru. Tool yang butuh persetujuan tetap meminta persetujuan saat run.

### 3.5 Uji
- Parser cron dan zona waktu (termasuk pergantian hari dan DST, meski Indonesia tanpa DST).
- Jadwal `once` dan `recurring` jalan tepat waktu (uji dengan interval 1 menit).
- `cancel` dan `pause` mencegah run berikutnya.
- Restart core tidak menghilangkan atau menggandakan jadwal.
- Dua proses tidak menjalankan jadwal yang sama.
- Waktu disimpan dalam UTC agar perbandingan dan pemulihan konsisten. Tanggal di konteks model dan jam di `os_info` memakai zona host. Input `runAt` tanpa offset memakai zona jadwal. Cron melewati jam yang hilang saat DST dan menjalankan jam yang terulang sekali.

## 4. Tahap 2: Target Telegram dan email

- **Telegram** memakai bot akun pemilik jadwal dan chat ID yang sudah dipasangkan. Saat mengirim, Core memeriksa ulang pasangan chat dan status pause bot.
- **Email** memakai SMTP yang terhubung di akun dan alamat tujuan eksplisit yang ditampilkan dalam kartu persetujuan. Kegagalan koneksi atau pengiriman tercatat di jadwal. Tes scheduler memakai pengiriman simulasi sehingga keberhasilan SMTP aktual perlu diverifikasi dengan akun yang telah dikonfigurasi.
- Pengiriman diklaim sebelum menghubungi kanal. Jika Core mati setelah klaim dan sebelum mendapat konfirmasi, status bisa tertinggal sebagai pengiriman belum terkonfirmasi. Core tidak mengulang pengiriman itu secara otomatis untuk mencegah duplikasi.
- Format laporan: ringkas, dengan sumber dan waktu pengambilan data. Batasi ukuran output.

## 5. Tahap 3: Laporan research terjadwal

Contoh: "setiap pagi jam 05, research topik X lalu kirim ringkasan ke Telegram".
- Gabungan jadwal (tahap 1) + `web_search` / `os_browser_fetch` + pengiriman (tahap 2).
- Setiap run mencatat sumber yang dipakai.
- Jika research gagal, kirim pemberitahuan kegagalan, jangan laporan kosong.

## 6. Urutan kerja yang disarankan

1. Tahap 0 (`schedule_cancel`). Kecil, langsung memperbaiki kebutuhan saat ini.
2. Tahap 1 untuk reminder ke chat.
3. Perbaiki `email_send` dan pastikan Telegram terhubung.
4. Tahap 2 dan 3.

## 7. Risiko dan pertanyaan terbuka

- `schedule_followup` tetap tersedia untuk lanjutan sederhana. Jadwal persisten membuat satu entri follow-up per kejadian agar jalur antrean dan kebijakan run tetap sama.
- Anggaran harian khusus scheduler belum ditetapkan. Batas jumlah jadwal dan plafon per run sudah berlaku.

## 8. Bukti verifikasi (diisi setelah implementasi)

- [ ] `schedule_cancel` membatalkan follow-up `e3c37d78-...`
- [x] Reminder jatuh tempo setelah 1 menit pada jam uji dan membuat satu run pada SQLite terisolasi
- [x] Store baru dan dua worker membaca jadwal yang sama tanpa menggandakan run pada SQLite
- [x] Dua worker pada PostgreSQL terisolasi hanya mengklaim satu kejadian
- [x] Kill switch, pause, resume, pembatalan, serta pengiriman gagal ke penerima simulasi lolos uji integrasi
- [ ] Uji pengiriman dengan bot Telegram dan SMTP nyata
- [ ] Uji native macOS/Linux melalui matriks CI

Verifikasi lokal: uji terfokus scheduler, zona waktu, dan kanal lulus. `npm run verify` mencatat 0 pelanggaran source dan 423 tes UI lulus. Suite Core mencatat 611 lulus, 2 gagal, 6 dibatalkan, dan 13 dilewati dalam lingkungan Windows ini. Kegagalan di luar pengujian scheduler.
