# Desain: jadwal berulang (cron) untuk follow-up

Status: USULAN, menunggu persetujuan. Belum ada kode.

## Masalah
`followups` hanya sekali jalan (delay/at, maks 7 hari, rantai maks MAX_CHAIN). "Tiap pagi jam 8" belum bisa.

## Opsi yang ditolak
Menjadwal ulang follow-up berikutnya dari follow-up yang baru selesai. Ini menabrak `MAX_CHAIN` dan `MAX_PENDING`,
dan satu kegagalan memutus seluruh rantai.

## Usulan: tabel terpisah `viper_pro.followup_schedules`
Kolom: id, actor_id, app_id, tenant_key, conversation_id, prompt, interval_minutes (>= 15) ATAU daily_at (HH:MM UTC),
provider/model/effort (nullable), enabled (0/1), next_due_at, last_fired_at, fire_count, max_fires (nullable), created_at.

Cara kerja: timer yang sudah ada di FollowupStore (setInterval) memeriksa schedules yang due. Untuk tiap schedule due,
membuat satu baris `followups` biasa (chain_depth = 1, tanpa parent), lalu menggeser next_due_at.
Dengan begitu jalur eksekusi, persetujuan, dan pengiriman Telegram yang ada dipakai ulang.

## Pengaman
- Interval minimum 15 menit; maksimum 5 schedule aktif per akun.
- Dilewati bila schedule sebelumnya masih pending/running (tidak menumpuk).
- Auto-nonaktif setelah 3 kegagalan berturut-turut, atau setelah max_fires.
- Tidak ada catch-up: bila core mati, firing yang terlewat dilewati, bukan ditembakkan sekaligus.
- Tidak tersedia untuk model provider "chatgpt" (sama seperti follow-up sekarang).

## Migrasi (bagian berisiko)
- Tambah DDL di `followups/schema.ts` untuk SQLITE dan POSTGRES, dengan nomor schema_version berikutnya.
- Migrator SQLite memverifikasi objek skema persis sama dengan migrasi: wajib lewat daftar migrasi resmi, bukan CREATE saat runtime.
- Tes: migrasi dari DB lama, firing sekali, skip saat overlap, auto-disable.

## Antarmuka
Tool agen: `schedule_recurring`, `schedule_recurring_list`, `schedule_recurring_cancel`. Telegram: `/schedules` menampilkan keduanya.

## Perlu persetujuan
1. Skema dan migrasi baru (perubahan DB permanen).
2. Batas: interval >= 15 menit, 5 schedule per akun.
