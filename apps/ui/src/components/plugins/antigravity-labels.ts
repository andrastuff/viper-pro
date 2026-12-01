export interface AntigravityCopy {
  readonly description: string;
  readonly tabModels: (count: number) => string;
  readonly tabAuth: string;
  readonly warning: string;
  readonly connect: string;
  readonly loginGoogle: string;
  readonly switchGoogle: string;
  readonly switchAccountShort: string;
  readonly disconnect: string;
  readonly activeBannerTitle: string;
  readonly activeBannerAs: (email: string) => string;
  readonly activeBannerDesc: string;
  readonly idleBannerTitle: string;
  readonly idleBannerDesc: string;
  readonly goConnect: string;
  readonly activeInChat: string;
  readonly chooseInChat: string;
  readonly oauthCardTitle: string;
  readonly oauthCardSwitchTitle: string;
  readonly oauthCardDesc: string;
  readonly localCardTitle: string;
  readonly localCardDesc: string;
  readonly sourceEncrypted: string;
  readonly waiting: string;
  readonly failed: string;
  readonly subtitle: string;
  readonly cardActive: string;
  readonly active: string;
  readonly notConnected: string;
  readonly manage: string;
  readonly close: string;
  readonly quotaLabel: string;
}

const COPY_ID: AntigravityCopy = {
  description: "Hubungkan akun Google atau sesi Antigravity IDE lokal untuk menggunakan model melalui OAuth Bridge.",
  tabModels: (count) => `Model Tersedia (${count})`,
  tabAuth: "Otorisasi & Akun Baru",
  warning: "Integrasi tidak resmi; Google dapat mengubah akses atau membatasi akun.",
  connect: "Hubungkan",
  loginGoogle: "Login dengan Akun Google (Tab Baru)",
  switchGoogle: "Ganti Akun Google (Tab Baru)",
  switchAccountShort: "Ganti Akun",
  disconnect: "Putuskan Sambungan",
  activeBannerTitle: "Antigravity Bridge Aktif",
  activeBannerAs: (email) => `Terhubung sebagai ${email}`,
  activeBannerDesc: "Viper menggunakan kuota akun Google ini secara terpisah dari token Antigravity IDE lokal.",
  idleBannerTitle: "Belum ada akun Google yang terhubung",
  idleBannerDesc: "Masuk melalui tab Otorisasi & Akun Baru atau impor sesi Antigravity IDE lokal.",
  goConnect: "Hubungkan Akun",
  activeInChat: "Aktif di Chat",
  chooseInChat: "Pilih model melalui pemilih model di chat.",
  oauthCardTitle: "Langkah 1: Login Akun Google",
  oauthCardSwitchTitle: "Ganti Akun Google (OAuth Browser)",
  oauthCardDesc: "Buka halaman login resmi Google di browser untuk memilih akun Google yang ingin dipakai Viper.",
  localCardTitle: "Sesi Antigravity IDE Lokal",
  localCardDesc: "1-Klik impor token Antigravity IDE dari mesin ini",
  sourceEncrypted: "Kredensial Lokal Terenkripsi",
  waiting: "Selesaikan persetujuan login Google di jendela browser.",
  failed: "Login Google gagal atau dibatalkan. Coba lagi.",
  subtitle: "Gunakan Antigravity via OAuth Bridge",
  cardActive: "OAuth Bridge Aktif",
  active: "Aktif",
  notConnected: "Belum Terhubung",
  manage: "Kelola",
  close: "Tutup",
  quotaLabel: "Kuota",
};

const COPY_EN: AntigravityCopy = {
  description: "Connect your Google account or local Antigravity IDE session through the OAuth Bridge.",
  tabModels: (count) => `Available Models (${count})`,
  tabAuth: "Authorization & Account",
  warning: "Unofficial integration; Google may change access or restrict the account.",
  connect: "Connect",
  loginGoogle: "Sign in with Google (New Tab)",
  switchGoogle: "Switch Google Account (New Tab)",
  switchAccountShort: "Switch Account",
  disconnect: "Disconnect",
  activeBannerTitle: "Antigravity Bridge Active",
  activeBannerAs: (email) => `Connected as ${email}`,
  activeBannerDesc: "Viper uses this Google account quota independently from local Antigravity IDE tokens.",
  idleBannerTitle: "No Google account connected yet",
  idleBannerDesc: "Sign in under Authorization & Account or import a local Antigravity IDE session.",
  goConnect: "Connect Account",
  activeInChat: "Active in Chat",
  chooseInChat: "Choose a model using the chat model picker.",
  oauthCardTitle: "Step 1: Sign in with Google",
  oauthCardSwitchTitle: "Switch Google Account (Browser OAuth)",
  oauthCardDesc: "Open Google's official sign-in page in your browser to choose the Google account Viper should use.",
  localCardTitle: "Local Antigravity IDE Session",
  localCardDesc: "1-Click import token from Antigravity IDE on this machine",
  sourceEncrypted: "Encrypted Local Credential",
  waiting: "Finish Google sign-in in the browser window.",
  failed: "Google sign-in failed or was cancelled. Retry.",
  subtitle: "Use Antigravity via OAuth Bridge",
  cardActive: "OAuth Bridge Active",
  active: "Active",
  notConnected: "Not Connected",
  manage: "Manage",
  close: "Close",
  quotaLabel: "Quota",
};

export function antigravityCopy(id: boolean): AntigravityCopy {
  return id ? COPY_ID : COPY_EN;
}
