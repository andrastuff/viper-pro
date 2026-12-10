# Telegram Viper Pro

Hubungkan bot dari **Viper → Pengaturan → Plugins → Telegram**. Bot yang terhubung berjalan di core, memakai akun
Viper pemiliknya, dan melayani satu chat pribadi yang telah dipasangkan. Pengelolaan bot dari pengaturan tidak
memerlukan restart core.

## Mode persetujuan dan status

- Pilihan **Tanya izin** atau **Selalu izinkan** di chat Web maupun pengaturan Perilaku berlaku untuk akun Viper yang
  sama di Web dan Telegram. Untuk pilihan lama yang tersimpan di browser, buka chat Web dengan akun yang sama agar
  pilihan itu disalin sekali jika akun belum memiliki pengaturan.
- Jika Viper perlu persetujuan saat mode **Tanya izin** aktif, Telegram mengirim tombol **Setujui** dan **Tolak**.
  Keputusan otomatis dan manual tetap memakai validasi approval Engine untuk ID, revisi, proposal, dan masa berlaku.
- Viper menampilkan indikator mengetik selama bekerja. Setelah sekitar 15 detik, satu pesan status senyap muncul dan
  diperbarui di tempat tiap menit. Indikator berhenti saat Viper selesai, menunggu persetujuan atau jawaban, atau
  pekerjaan dihentikan.
- Jika pesan baru tiba saat Viper masih bekerja, Telegram memberi tahu status pekerjaan yang sedang berjalan.
  Jika Viper sedang menunggu jawaban klarifikasi, balasan teks diteruskan ke run yang sama.
- `/stop` membatalkan pekerjaan yang sedang dilacak dan menjeda bot sampai `/resume`. Gunakan `/status` untuk melihat
  aktivitas saat ini dan `/new` untuk memulai percakapan baru setelah run selesai atau dibatalkan.
- Ketika Engine mengonfirmasi batas pengerjaan yang bisa dilanjutkan, bot dapat melanjutkan hingga batas
  `VIPER_TELEGRAM_AUTO_CONTINUE` (default 3, rentang 0–10).

Pola indikator mengetik dan satu pesan status yang diperbarui di tempat mengikuti
[panduan messaging Hermes](https://hermesagent.com/docs/user-guide/messaging#mobile-friendly-progress-defaults).

## Proses Telegram terpisah

Untuk instalasi yang menjalankan polling Telegram sebagai proses terpisah, buat bot di @BotFather dan token API Viper
dari pengaturan akun. Tambahkan konfigurasi berikut ke `.env` root.

```
VIPER_TELEGRAM_BOT_TOKEN=123456:ABC...
VIPER_TELEGRAM_VIPER_TOKEN=vpt_...
VIPER_TELEGRAM_ALLOWED_CHAT_IDS=111111111
VIPER_TELEGRAM_AUTO_CONTINUE=3
VIPER_PRO_URL=http://127.0.0.1:4400
```

Jalankan `npm --prefix apps/core run channel:telegram`. Daftar chat wajib diisi dan semua chat di dalam daftar memakai
akun di balik token API tersebut. Token API dapat membaca mode persetujuan. Perubahan mode memerlukan sesi Web.

## Pemulihan

Bot menyimpan offset, percakapan, run aktif, dan referensi kartu persetujuan. Setelah restart, gateway membaca status
run dari Engine dan dapat melanjutkan pengiriman hasil atau menerima keputusan dari kartu yang masih berlaku.
Bot memeriksa identitas pengirim, chat, pesan kartu, dan revisi terkini sebelum menerima keputusan.
Proses terpisah menyimpan state di `.viper/state/telegram.json` dan bot yang dikelola core menyimpannya per akun.
