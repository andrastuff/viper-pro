import type { GoogleService } from "@/lib/plugins/google-api";
import { GmailIcon, GoogleCalendarIcon, GoogleContactsIcon, GoogleDocsIcon, GoogleDriveIcon, GoogleSheetsIcon } from "./BrandIcons";

/** Texts of Settings → Plugins (kept here, not in the shared dictionaries, while that area is still moving). */
const id = {
  title: "Plugin", subtitle: "Hubungkan layanan agar Viper bisa bekerja dengan alat Anda.",
  workspaceGroup: "Workspace", workspaceGroupDesc: "Hubungkan aplikasi kerja Anda.",
  workspaceGoogle: "Google Workspace", workspaceMicrosoft: "Microsoft 365", workspaceDuluin: "Duluin Workspace",
  workspaceGoogleDesc: "Gmail, Google Kalender, Kontak, Drive, Sheets, dan Dokumen.",
  workspaceMicrosoftDesc: "Outlook, Kalender Teams, OneDrive, Excel, dan Word.",
  workspaceDuluinDesc: "HRIS, Absensi & Presensi, Manajemen Cuti, dan Slip Gaji.",
  soon: "Segera Hadir",
  googleGroup: "Google Workspace", googleGroupDesc: "Masuk dengan akun Google Anda. Token hanya disimpan terenkripsi di server Viper ini.",
  connected: "Terhubung", add: "Hubungkan", manage: "Kelola", disconnect: "Putuskan", loading: "Memuat…", failed: "Status plugin tidak bisa dimuat.",
  services: {
    gmail: ["Gmail", "Cari, baca, buat draf, dan kirim email"], calendar: ["Google Kalender", "Lihat dan buat acara"],
    contacts: ["Google Kontak", "Cari kontak"], drive: ["Google Drive", "Cari, baca, dan unggah file"],
    sheets: ["Google Sheets", "Baca dan ubah spreadsheet"], docs: ["Google Dokumen", "Baca dan tulis dokumen"],
  } as Record<GoogleService, [string, string]>,
  pickTitle: "Pilih layanan Google", pickDesc: "Bisa diubah kapan saja. Tindakan seperti mengirim email tetap meminta persetujuan Anda.",
  enableApiHint: "Jika layanan belum aktif di project Google Cloud Anda, aktifkan langsung:",
  enableInGoogle: "Aktifkan di Console",
  connectGoogle: "Hubungkan ke Google", reconnect: "Perbarui akses Google", waiting: "Menunggu persetujuan di jendela Google…",
  cancelWait: "Batal", popupBlocked: "Popup diblokir browser; melanjutkan di tab ini…", connectedAs: (email: string) => `Terhubung sebagai ${email}`,
  done: "Google terhubung.", pickOne: "Pilih minimal satu layanan.",
  pasteTitle: "Langkah terakhir", pasteDesc: "Setelah menyetujui di Google, browser membuka alamat yang gagal dimuat (localhost). Itu normal: salin seluruh alamat dari address bar lalu tempel di sini.",
  pastePlaceholder: "http://localhost:47615/viper-google-callback?state=…&code=…", pasteSubmit: "Selesaikan", openGoogle: "Buka halaman Google",
  setupTitle: "Siapkan OAuth client Google", setupDesc: "Sekali saja, sekitar 5 menit. Viper memakai client milik Anda sendiri, seperti agent open-source lain (workspace-mcp).",
  steps: [
    ["Buat project", "Buka Google Cloud Console dan buat (atau pilih) project."],
    ["Aktifkan API", "Aktifkan Gmail API, Google Calendar API, People API, Google Drive API, Google Sheets API, dan Google Docs API."],
    ["Layar persetujuan", "Di Google Auth Platform → Branding/Audience: isi nama aplikasi, tambahkan email Anda sebagai test user. Lalu Publish app (In production) agar login tidak kedaluwarsa tiap 7 hari; peringatan \"belum diverifikasi\" boleh dilewati untuk pemakaian sendiri."],
    ["Buat client", "Clients → Create client → tipe Desktop app (paling mudah) atau Web application, lalu unduh JSON-nya."],
  ] as [string, string][],
  openConsole: "Buka Google Cloud Console", uploadJson: "Unggah file JSON client", orPaste: "atau tempel manual",
  clientId: "Client ID", clientSecret: "Client secret", clientType: "Tipe client", desktop: "Desktop app", web: "Web application",
  redirectHint: "Untuk tipe Web application, daftarkan redirect URI ini di Google Cloud:", copy: "Salin", copied: "Tersalin",
  saveClient: "Simpan client", saving: "Menyimpan…", clientSaved: "Client tersimpan (terenkripsi).", clientLabel: "OAuth client",
  removeClient: "Hapus client", removeConfirm: "Menghapus client juga memutus koneksi Google. Lanjutkan?", cancel: "Batal",
  genericError: "Terjadi kesalahan. Coba lagi.",
  accountsTitle: "Akun Google", defaultBadge: "Default", makeDefault: "Jadikan default", addAccount: "Tambah akun Google",
  accountsCount: (count: number) => `${count} akun Google`, disconnectAccount: "Putuskan akun",
  disconnectAccountConfirm: (email: string) => `Memutus ${email}? Akun Google lain tetap terhubung.`,
  accountsHint: "Agen memakai akun default, atau akun yang Anda sebut (mis. akun kantor).",
};
export type PluginLabels = typeof id;

const en: PluginLabels = {
  ...id,
  title: "Plugins", subtitle: "Connect services so Viper can work with your tools.",
  workspaceGroup: "Workspace", workspaceGroupDesc: "Connect your work apps.",
  workspaceGoogle: "Google Workspace", workspaceMicrosoft: "Microsoft 365", workspaceDuluin: "Duluin Workspace",
  workspaceGoogleDesc: "Gmail, Google Calendar, Contacts, Drive, Sheets, and Docs.",
  workspaceMicrosoftDesc: "Outlook, Teams Calendar, OneDrive, Excel, and Word.",
  workspaceDuluinDesc: "HRIS, Attendance, Leave Management, and Payroll.",
  soon: "Coming Soon",
  googleGroupDesc: "Sign in with your Google account. Tokens are stored encrypted on this Viper server only.",
  connected: "Connected", add: "Connect", manage: "Manage", disconnect: "Disconnect", loading: "Loading…", failed: "Plugin status could not be loaded.",
  services: {
    gmail: ["Gmail", "Search, read, draft and send email"], calendar: ["Google Calendar", "View and create events"],
    contacts: ["Google Contacts", "Search contacts"], drive: ["Google Drive", "Search, read and upload files"],
    sheets: ["Google Sheets", "Read and edit spreadsheets"], docs: ["Google Docs", "Read and write documents"],
  },
  pickTitle: "Choose Google services", pickDesc: "You can change this any time. Actions such as sending email still ask for your approval.",
  enableApiHint: "If a service is not enabled in your Google Cloud project yet, enable it directly:",
  enableInGoogle: "Enable in Console",
  connectGoogle: "Connect to Google", reconnect: "Update Google access", waiting: "Waiting for approval in the Google window…",
  cancelWait: "Cancel", popupBlocked: "The browser blocked the popup; continuing in this tab…", connectedAs: (email: string) => `Connected as ${email}`,
  done: "Google connected.", pickOne: "Choose at least one service.",
  pasteTitle: "Last step", pasteDesc: "After approving on Google, the browser opens an address that fails to load (localhost). That is expected: copy the whole address from the address bar and paste it here.",
  pasteSubmit: "Finish", openGoogle: "Open Google's page",
  setupTitle: "Set up your Google OAuth client", setupDesc: "Once, about 5 minutes. Viper uses your own client, like other open-source agents (workspace-mcp).",
  steps: [
    ["Create a project", "Open Google Cloud Console and create (or pick) a project."],
    ["Enable APIs", "Enable the Gmail API, Google Calendar API, People API, Google Drive API, Google Sheets API and Google Docs API."],
    ["Consent screen", "In Google Auth Platform → Branding/Audience: set an app name and add your email as a test user. Then Publish app (In production) so sign-in does not expire every 7 days; the \"unverified app\" warning is fine for your own use."],
    ["Create the client", "Clients → Create client → Desktop app (simplest) or Web application, then download its JSON."],
  ],
  openConsole: "Open Google Cloud Console", uploadJson: "Upload the client JSON file", orPaste: "or paste it manually",
  clientType: "Client type", redirectHint: "For a Web application client, register this redirect URI in Google Cloud:", copy: "Copy", copied: "Copied",
  saveClient: "Save client", saving: "Saving…", clientSaved: "Client saved (encrypted).", removeClient: "Remove client",
  removeConfirm: "Removing the client also disconnects Google. Continue?", cancel: "Cancel", genericError: "Something went wrong. Try again.",
  accountsTitle: "Google accounts", defaultBadge: "Default", makeDefault: "Make default", addAccount: "Add a Google account",
  accountsCount: (count: number) => `${count} Google accounts`, disconnectAccount: "Disconnect account",
  disconnectAccountConfirm: (email: string) => `Disconnect ${email}? Your other Google accounts stay connected.`,
  accountsHint: "The agent uses the default account, or the one you name (for example your work account).",
};

export const pluginLabels = (locale: string): PluginLabels => (locale === "en" ? en : id);

export const SERVICE_ICONS: Record<GoogleService, { icon: React.ComponentType<{ readonly className?: string }>; tint: string }> = {
  gmail: { icon: GmailIcon, tint: "bg-background ring-1 ring-border/60 shadow-xs" },
  calendar: { icon: GoogleCalendarIcon, tint: "bg-background ring-1 ring-border/60 shadow-xs" },
  contacts: { icon: GoogleContactsIcon, tint: "bg-background ring-1 ring-border/60 shadow-xs" },
  drive: { icon: GoogleDriveIcon, tint: "bg-background ring-1 ring-border/60 shadow-xs" },
  sheets: { icon: GoogleSheetsIcon, tint: "bg-background ring-1 ring-border/60 shadow-xs" },
  docs: { icon: GoogleDocsIcon, tint: "bg-background ring-1 ring-border/60 shadow-xs" },
};
