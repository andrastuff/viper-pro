import type { BotState } from "@/lib/plugins/telegram-api";

const id = {
  group: "Saluran chat", groupDesc: "Ajak Viper bekerja dari aplikasi chat. Setiap pengguna memakai bot miliknya sendiri.",
  name: "Telegram", desc: "Beri tugas & setujui aksi dari HP",
  connectedShort: "Terhubung", needsAttention: "Perlu dicek", connect: "Hubungkan",
  connectedTo: (bot: string) => `Terhubung ke @${bot}`, notPaired: "Bot siap, chat belum dihubungkan", paused: "Dijeda",
  title: "Hubungkan Telegram", subtitle: "Sekali saja, sekitar 2 menit. Hubungkan bot Telegram Anda agar bisa memberi tugas dan menerima notifikasi dari HP.",
  manageTitle: "Telegram", manageSubtitle: "Kelola bot Telegram dan chat yang terhubung ke server Viper ini.",
  step1: "Buat bot", step1Desc: "Buka @BotFather di Telegram, kirim /newbot, beri nama, lalu salin token yang diberikan.",
  openBotFather: "Buka @BotFather",
  step2: "Tempel token bot", tokenLabel: "Token bot", tokenPlaceholder: "123456789:AA...", tokenInvalid: "Format token tidak cocok. Salin seluruh token dari @BotFather (angka, titik dua, lalu huruf).",
  tokenHint: "Token disimpan terenkripsi di server Viper ini dan tidak pernah ditampilkan lagi.",
  verify: "Periksa & simpan",
  step3: "Hubungkan chat Anda", step3Desc: "Tekan tombol di bawah, lalu tekan Start di Telegram. Tautan berlaku 10 menit dan hanya sekali pakai.",
  openTelegram: "Buka di Telegram", waitingPair: "Menunggu Anda menekan Start di Telegram…", newLink: "Buat tautan baru", linkExpired: "Tautan kedaluwarsa. Buat tautan baru.",
  paired: "Chat terhubung", pairedAs: (user: string | null) => user ? `Terhubung dengan @${user}` : "Chat pribadi terhubung",
  commands: "Di Telegram: kirim tugas biasa. /stop menghentikan & menjeda, /resume mengaktifkan lagi, /new percakapan baru.",
  sendTest: "Kirim pesan uji", testSent: "Pesan uji terkirim. Cek Telegram Anda.",
  pause: "Jeda", resume: "Aktifkan", disconnect: "Putuskan", disconnectDesc: "Bot dihentikan, token dan pasangan chat dihapus, token API otomatisnya dicabut.",
  cancel: "Batal", close: "Tutup", loading: "Memuat Telegram…", failed: "Status Telegram tidak dapat dimuat.",
  disabled: "Pemilik Viper menonaktifkan saluran chat.",
  states: { running: "Aktif", stopped: "Berhenti", token_revoked: "Token ditolak Telegram. Hubungkan ulang dengan token baru.",
    conflict: "Bot ini juga dipakai program lain (mis. gateway lama). Hentikan program itu.", error: "Gangguan koneksi ke Telegram, mencoba lagi…" } satisfies Record<BotState, string>,
};

export type TelegramLabels = typeof id;

const en: TelegramLabels = {
  group: "Chat channels", groupDesc: "Work with Viper from chat apps. Every user brings their own bot.",
  name: "Telegram", desc: "Give tasks & approve actions from your phone",
  connectedShort: "Connected", needsAttention: "Needs attention", connect: "Connect",
  connectedTo: (bot) => `Connected to @${bot}`, notPaired: "Bot ready, chat not linked yet", paused: "Paused",
  title: "Connect Telegram", subtitle: "Once, about 2 minutes. Connect your Telegram bot to assign tasks and receive notifications from your phone.",
  manageTitle: "Telegram", manageSubtitle: "Manage the Telegram bot and chat connected to this Viper server.",
  step1: "Create a bot", step1Desc: "Open @BotFather in Telegram, send /newbot, choose a name, then copy the token it gives you.",
  openBotFather: "Open @BotFather",
  step2: "Paste the bot token", tokenLabel: "Bot token", tokenPlaceholder: "123456789:AA...", tokenInvalid: "This does not look like a bot token. Copy the whole token from @BotFather (digits, a colon, then letters).",
  tokenHint: "The token is stored encrypted on this Viper server and never shown again.",
  verify: "Check & save",
  step3: "Link your chat", step3Desc: "Press the button below, then press Start in Telegram. The link is valid for 10 minutes and works once.",
  openTelegram: "Open in Telegram", waitingPair: "Waiting for you to press Start in Telegram…", newLink: "New link", linkExpired: "The link expired. Create a new one.",
  paired: "Chat linked", pairedAs: (user) => user ? `Linked with @${user}` : "Private chat linked",
  commands: "In Telegram: send tasks as usual. /stop stops & pauses, /resume turns it back on, /new starts a new conversation.",
  sendTest: "Send test message", testSent: "Test message sent. Check Telegram.",
  pause: "Pause", resume: "Resume", disconnect: "Disconnect", disconnectDesc: "Stops the bot, deletes the token and chat link, revokes its automatic API token.",
  cancel: "Cancel", close: "Close", loading: "Loading Telegram…", failed: "Telegram status could not be loaded.",
  disabled: "The Viper owner disabled chat channels.",
  states: { running: "Active", stopped: "Stopped", token_revoked: "Telegram rejected the token. Reconnect with a new token.",
    conflict: "Another program polls this bot (e.g. an old gateway). Stop it.", error: "Connection problem with Telegram, retrying…" },
};

export const telegramLabels = (locale: string): TelegramLabels => (locale === "en" ? en : id);
