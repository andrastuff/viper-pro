# PLAN-BRANCHING: cabang percakapan dari bubble

Status: **P0 selesai** (2026-12-01; viper-engine `9ce6b1f`).

## Keputusan

Setiap cabang adalah **percakapan baru**. Percakapan asal tidak pernah diubah. Engine tetap mengenal satu
riwayat lurus per percakapan, jadi checkpoint, konteks, memori, dan cache prompt tidak perlu memahami pohon pesan.
Versi di tempat (`< 1/2 >` di satu bubble) sengaja tidak dibuat.

## Engine

`POST /api/v1/conversations/{id}/fork` dengan body `{ untilMessageId, title? }`, respons 201 `ConversationForked`.

- Menyalin pesan sampai `untilMessageId` (inklusif) ke percakapan baru milik pemilik yang sama, dalam satu transaksi.
  Setiap salinan mendapat ID baru, tanpa run (`MessageAppend.imported`). Validasi pasangan tool call tetap berlaku.
- `untilMessageId` harus jawaban akhir (pesan asisten tanpa tool call). Potongan di tengah langkah tool ditolak
  (400), pesan yang tidak dikenal 404, pemilik lain 404.
- Judul default: `Cabang · <judul asal>`.
- Tes: `tests/integration/postgres/http-conversation-fork.test.ts`, SQLite `message-store.test.ts`.

## UI (`apps/ui`)

Komponen terpisah di `src/components/chat/branching/`. Untuk mencopot fitur, cukup hapus tiga titik pasangnya:

| Titik pasang | Komponen | Isi |
| --- | --- | --- |
| Baris aksi jawaban (`MessageItem`) | `AssistantMessageMeta` | ⋯ → **Coba lagi**, **Buat cabang** |
| Bubble pengguna (`MessageItem`) | `UserMessageShell` | ⋯ → **Edit pesan** (editor di tempat), **Salin teks** |
| Atas thread (`Thread`) | `BranchBanner` | "Dicabangkan dari *judul*" + tautan kembali |

Logika ada di `src/lib/chat/branching.ts`, aksi di `use-branching.ts`, dan klien API di `lib/viper/branch-client.ts`.

- **Buat cabang**: salin sampai jawaban ini, lalu buka cabangnya.
- **Coba lagi**: salin sampai jawaban sebelumnya, lalu kirim ulang pertanyaan giliran ini.
- **Edit pesan**: salin sampai jawaban sebelum pesan itu, lalu kirim teks baru. Kalau pesan itu yang pertama,
  Viper membuka chat baru.
- Bubble UI dipetakan ke pesan engine lewat **urutan pesan pengguna**. Bubble live memakai ID lokal, dan satu bubble
  asisten menggabungkan satu giliran.
- Menu disembunyikan saat run berjalan, dengan driver mock, atau sebelum percakapan ada.
- Asal cabang untuk banner disimpan di `localStorage` (hanya di browser ini).

## Batasan

- File di workspace **tidak** bercabang. Perubahan file dari cabang juga mengenai percakapan asal.
- Follow-up terjadwal, approval tertunda, dan status Self-check tidak ikut tersalin.
- Run pertama di cabang tidak memakai cache prompt percakapan asal (biaya sekali).
- Waktu pesan belum ditampilkan di menu, karena engine belum mengirim waktu per pesan.

## Berikutnya (belum dikerjakan)

- P1: penanda cabang di sidebar dan asal cabang yang tersimpan di server (lintas perangkat).
- P2: "Cabang ringkas" (ringkasan handoff, bukan salinan penuh) untuk percakapan sangat panjang.
- P3: cabang dengan git worktree terisolasi untuk pekerjaan yang mengubah file.
