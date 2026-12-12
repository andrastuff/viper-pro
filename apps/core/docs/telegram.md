# Telegram Viper Pro

Hubungkan bot dari **Viper → Pengaturan → Plugins → Telegram**. Bot yang terhubung berjalan di core, memakai akun
Viper pemiliknya, dan melayani satu chat pribadi yang telah dipasangkan. Pengelolaan bot dari pengaturan tidak
memerlukan restart core.

## Mode persetujuan dan status

- Pilihan **Tanya izin** atau **Selalu izinkan** di chat Web maupun pengaturan Perilaku berlaku untuk akun Viper yang
  sama di Web dan Telegram. Untuk pilihan lama yang tersimpan di browser, buka chat Web dengan akun yang sama agar
  pilihan itu disalin sekali jika akun belum memiliki pengaturan.
- Saat mode **Tanya izin** aktif, kartu menyediakan **Setujui** untuk satu tindakan dan **Tolak**. Bot yang
  dikelola Core juga menyediakan **Selalu izinkan (Web dan Telegram)** untuk mengaktifkan persetujuan otomatis
  pada akun yang sama. Gunakan **Kembali ke Tanya izin** di `/status` untuk mematikannya.
  Keputusan otomatis dan manual memakai validasi Engine untuk ID, revisi, proposal, dan masa berlaku.
- Stream status memberi tahu bot saat persetujuan siap diperiksa atau run selesai. Jika stream terputus, bot tetap memeriksa status secara berkala.
- Viper menampilkan indikator mengetik selama bekerja. Setelah sekitar 15 detik, satu pesan status senyap muncul dan
  diperbarui di tempat tiap menit. Indikator berhenti saat Viper selesai, menunggu persetujuan atau jawaban, atau
  pekerjaan dihentikan.
- Jika pesan baru tiba saat Viper masih bekerja, Telegram memberi tahu status pekerjaan yang sedang berjalan.
- `/status` menampilkan pekerjaan aktif dan mode persetujuan akun. Tombol **Hentikan tugas ini** di status
  membatalkan run tersebut. Jika URL publik Web tersedia, tombol **Buka pengaturan** membuka pengaturan akun.
- `/stop` membatalkan pekerjaan yang sedang dilacak dan menjeda bot sampai `/resume`. Gunakan `/status` untuk melihat
  aktivitas saat ini dan `/new` untuk memulai percakapan baru setelah run selesai atau dibatalkan.
- Ketika Engine mengonfirmasi batas pengerjaan yang bisa dilanjutkan, bot dapat melanjutkan hingga batas
  `VIPER_TELEGRAM_AUTO_CONTINUE` (default 3, rentang 0–10).

Pola indikator mengetik dan satu pesan status yang diperbarui di tempat mengikuti
[panduan messaging Hermes](https://hermesagent.com/docs/user-guide/messaging#mobile-friendly-progress-defaults).

## Viper Ask dan hasil pekerjaan

- Viper menerima penanda **Via Telegram** pada input dari bot. Teks pesan pengguna disimpan seperti dikirim.
- Untuk pertanyaan dengan satu pilihan, tekan tombol jawabannya. Untuk beberapa pilihan, tekan setiap pilihan
  yang diinginkan lalu **Konfirmasi pilihan**. Balasan teks juga bisa digunakan sesuai petunjuk kartu, termasuk
  nomor pilihan jika pertanyaan hanya menerima opsi yang tersedia.
- Saat model mengalirkan teks, Telegram dapat menampilkan draf yang diperbarui selama model menjawab. Viper
  mengirim jawaban akhir sebagai pesan biasa setelah run selesai.
- File dari pekerjaan yang berhasil dipublikasikan dikirim sebagai dokumen Telegram ke chat yang dipasangkan.
  Bot API mendukung berkas hingga 50 MB per dokumen. Jika pengiriman gagal, hasilnya bisa dibuka dari chat Web
  selama tautan unduhan masih berlaku.
- Bot mengirim hasil run yang dimulai atau dilanjutkan otomatis oleh Telegram. Jika salah satu run itu meminta
  jawaban atau approval, keputusan dari Web tetap melanjutkan run tersebut. Turn baru yang dimulai dari Web
  ditampilkan di Web saja, termasuk ketika Web membuka percakapan yang sebelumnya dipakai Telegram.

Untuk menampilkan tombol menuju Web dari Telegram, atur `VIPER_TELEGRAM_WEB_URL` ke URL publik antarmuka Viper
yang bisa dibuka dari ponsel. Jika kosong, Telegram menggunakan `VIPER_PUBLIC_URL`.

## Proses Telegram terpisah

Untuk instalasi yang menjalankan polling Telegram sebagai proses terpisah, buat bot di @BotFather dan token API Viper
dari pengaturan akun. Tambahkan konfigurasi berikut ke `.env` root.

```
VIPER_TELEGRAM_BOT_TOKEN=123456:ABC...
VIPER_TELEGRAM_VIPER_TOKEN=vpt_...
VIPER_TELEGRAM_ALLOWED_CHAT_IDS=111111111
VIPER_TELEGRAM_AUTO_CONTINUE=3
VIPER_PRO_URL=http://127.0.0.1:4400
VIPER_TELEGRAM_WEB_URL=https://viper.example.com
```

Jalankan `npm --prefix apps/core run channel:telegram`. Daftar chat wajib diisi dan semua chat di dalam daftar memakai
akun di balik token API tersebut. Proses terpisah dapat membaca mode persetujuan akun. Untuk mengubah mode dari
Telegram, gunakan bot yang dikelola Core dari pengaturan Plugins.

## Pemulihan

Bot menyimpan offset, percakapan, run aktif, pilihan Viper Ask, serta referensi kartu persetujuan. Setelah restart,
gateway membaca status run dari Engine dan dapat melanjutkan pengiriman hasil atau menerima jawaban dari kartu
yang masih berlaku.
Bot memeriksa identitas pengirim, chat, pesan kartu, dan revisi terkini sebelum menerima keputusan.
Proses terpisah menyimpan state di `.viper/state/telegram.json` dan bot yang dikelola core menyimpannya per akun.
