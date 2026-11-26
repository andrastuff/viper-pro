# Agen permanen di Viper Pro

Di **Pengaturan → Tim agen → Agen permanen**, buat agen dengan nama dan instruksi yang sesuai dengan perannya. Pilih agen untuk mengirim tugas, melihat hasil, atau membatalkan tugas. Isi **Jadwalkan (opsional)** untuk memilih waktu di zona waktu browser. Viper menyimpan tugas dan akan menjalankan tugas yang sudah jatuh tempo saat host kembali aktif.

Untuk membagi pekerjaan, gunakan **Teruskan hasil** pada tugas pertama, pilih agen penerima, lalu isi tugas yang perlu dikerjakannya. Contohnya, Reviewer meninjau draf dan Editor merangkum temuannya. Inbox menunggu tugas awal selesai dengan hasil teks sebelum mengantrekan tugas berikutnya. Jika hasil awal tidak tersedia karena tugas gagal atau dibatalkan, tugas penerima ikut dibatalkan.

## Cara kerja

- Agen punya ID dan percakapan sendiri. Akses database mengikuti identitas akun, aplikasi, dan tenant yang sudah diautentikasi oleh host.
- Inbox menyimpan instruksi agen serta provider dan model akun saat tugas dikirim. Perubahan pengaturan berikutnya berlaku untuk tugas baru. Akun harus punya akses ke model yang dipilih saat tugas berjalan.
- Inbox memesan ID run saat tugas diterima. Scheduler memakai ID tersebut untuk menyimpan run dan pesan dalam satu transaksi Engine. SQLite menyimpan metadata dan jurnal Engine di dua file, sehingga pengantrean hanya menulis file Engine. ID permintaan memungkinkan pengiriman ulang dengan payload yang sama tanpa membuat run tambahan.
- Tugas terjadwal berjalan dalam mode teks dengan batas hingga 4 panggilan model, 24.000 token total, 4.096 token output, dan 60 detik per run. Riwayat agen tetap tersedia. Laporan yang diteruskan menjadi data rujukan dengan panjang maksimal 4.000 karakter.
- Migrasi tersedia untuk SQLite dan PostgreSQL. Startup standar menjalankannya otomatis. Untuk instalasi yang mematikan migrasi otomatis, gunakan migrasi Core yang sama seperti rilis lain.
- Scheduler memakai indeks tugas tertunda yang dibangun dari inbox saat migrasi. Setelah restart scheduler merekonsiliasi indeks dengan run Engine, termasuk run yang sudah dibuat sebelum indeks dibersihkan.

Worker memakai `VIPER_MAX_CHAT_BUBBLES` dari konfigurasi Pro untuk membatasi jumlah giliran pengguna yang dimuat ke konteks. Nilai default adalah 25 dan rentang yang diterima 5–500. Pesan run yang sedang berjalan tetap dimuat agar pemulihan dan tool call konsisten. Riwayat lengkap tetap tersedia di database.

## Checklist P4

- [x] Registry agen permanen dan percakapan terpisah, dengan pembaruan profil berbasis revisi.
- [x] Inbox, jadwal satu kali, pembatalan, status, serta handoff atas pilihan pengguna.
- [x] Integrasi UI dan pemulihan tugas setelah restart dengan SQLite.
- [x] Migrasi PostgreSQL dan perlindungan terhadap antrean ganda ketika scheduler bertabrakan.
- [x] Uji isolasi dua akun dan dua percakapan dengan model tiruan.
- [ ] Jadwal berulang dan pemicu dari event eksternal.
- [ ] Agen pengawas yang memilih penerima sendiri, memakai batas biaya lintas agen dan kebijakan persetujuan.
- [ ] Interoperabilitas antarpeladen jika dibutuhkan.

Tes backend dari `apps/core`:

```sh
node --env-file-if-exists=../../.env --import tsx --test tests/persistent-agents.test.mjs tests/schema-upgrade.test.mjs
```

Tes PostgreSQL memerlukan koneksi pengembangan yang bisa membuat database sementara. Tes UI dijalankan melalui `npm test` dari `apps/ui`.
