---
name: lean-token-workflow
description: "Kerja hemat token untuk Viper: grep dulu, baca per rentang baris, tool independen paralel, satu topik per run, konteks di bawah ~100 ribu token."
version: 2.0.0
tags: ["token", "efficiency", "workflow", "preference"]
---

# lean-token-workflow SOP

# Lean Token Workflow

Gunakan untuk semua pekerjaan kode dan analisis di workspace ini. Tujuannya menekan biaya token/API tanpa mengorbankan verifikasi.

## Aturan model
- Pakai model harian (Sonnet) untuk kerja rutin: baca, grep, edit kecil, tes.
- Pakai model berat (Opus) hanya untuk masalah sulit: diagnosis akar masalah yang gagal dua kali, atau perancangan perubahan lintas modul.

## Aturan konteks
- Satu topik per run. Jika topik baru tidak terkait, mulai run baru.
- Setelah jeda panjang, mulai run baru dengan ringkasan dari progress, bukan melanjutkan riwayat penuh.
- Jaga konteks di bawah ~100 ribu token. Jika mendekati batas, simpan hasil sementara ke progress lalu lanjutkan.

## Aturan membaca
1. Grep dulu (`os_grep`) untuk menemukan lokasi. Jangan membaca file utuh.
2. Baca per rentang baris (`os_file_read` dengan startLine/endLine), sekitar 40–120 baris.
3. Jangan baca ulang file yang sha256-nya sudah diketahui.
4. Hindari listing rekursif dari root, `node_modules`, atau `.git`.
5. Hindari output besar: batasi `maxBufferBytes` dan `limit` pada grep, dan pakai `tail` atau `head` di shell.

## Aturan paralel
- Tool yang tidak saling bergantung dijalankan dalam satu giliran yang sama, misalnya beberapa grep atau dua file yang berbeda.
- Jangan paralelkan edit ke file yang sama, dan jangan paralelkan langkah yang bergantung pada hasil sebelumnya.

## Aturan verifikasi
- Verifikasi tetap wajib: typecheck dan tes terkait setelah edit. Hemat token jangan mengorbankan bukti.
- Ringkas hasil tes ke angka lulus/gagal dan nama tes yang gagal, bukan log penuh.

## Pitfall
- Membaca file utuh besar atau listing root membuang konteks dan biaya tanpa menambah bukti.
- Mengulang tool yang sama dengan argumen identik menggandakan biaya tanpa hasil baru.


## Rules
- Jalankan satu os_project_check yang mencakup typecheck dan tes terkait, bukan beberapa panggilan terpisah. Batas kerja per topik: jika sudah lebih dari sekitar 40 panggilan tool tanpa hasil baru, simpan progress lalu mulai run baru.

## Pitfalls
- Skema tool skill: skill_read memakai field `skill` (bukan `name`); skill_patch menerima `skill`, `rule`, `pitfall`, `procedure`, `file`, `explanation` dan menolak `edits`, `reason`, `expectedRevision`; viper_usage tidak menerima field `prefix`. Argumen yang salah ditolak sebagai not_dispatched dan menghabiskan satu panggilan.
- Run dengan 81 panggilan tanpa cache (cache hit 0%) membawa input 309 hingga 360 ribu token per panggilan. Pemecahan run per topik dan batas panggilan mencegah pola ini.

## Contoh pola hemat vs boros
- Boros: `os_file_read` seluruh `start.ts` (300 baris) untuk mencari satu fungsi.
- Hemat: `os_grep` pola `function startPro` dengan batas hasil -> `os_file_read` baris 210-290.
- Boros: menjalankan seluruh suite tiap edit kecil. Hemat: tes yang mengimpor modul itu, lalu suite penuh sekali sebelum selesai.

## Anggaran per jenis tugas (panduan)
Perbaikan bug kecil: kurang dari ~30 ribu token. Fitur satu modul: ~60-80 ribu. Lintas modul: pecah menjadi beberapa run dengan catatan `progress_update` di antaranya.

## Memantau pemakaian
Panggil `viper_usage` bila ingin melihat ukuran konteks per panggilan dan tool yang paling sering dipakai; gunakan angka itu, bukan perasaan, untuk memutuskan optimisasi. Rata-rata input per panggilan yang terus naik menandakan riwayat membengkak: mulai run baru dengan ringkasan.

## Kapan boleh melonggarkan
Debugging sulit yang membutuhkan konteks luas atau perbandingan beberapa berkas: baca lebih banyak, tetapi tetap per rentang dan rangkum temuan ke catatan sebelum lanjut.

## Skill terkait
`systematic-debugging`, `codebase-inspection`, `conversation-journal`.
