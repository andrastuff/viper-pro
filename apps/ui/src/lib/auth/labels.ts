/** Texts of the first-run setup wizard and the sign-in page (PLAN-AUTH-ONBOARDING P2). */
export const authId = {
  setupTitle: "Selamat datang di Viper Pro", setupSubtitle: "Siapkan akun pemilik dan model AI. Hanya perlu sekali.",
  stepAccount: "Akun", stepModel: "Model AI", stepDone: "Selesai",
  code: "Kode setup", codeHint: "Kode tampil di terminal launcher (berlaku 30 menit).",
  displayName: "Nama tampilan", username: "Username", usernameHint: "3–32 huruf kecil, angka, titik, _ atau -.",
  password: "Password", passwordHint: "Minimal 8 karakter.", passwordConfirm: "Ulangi password", passwordMismatch: "Password tidak sama.",
  provider: "Penyedia model", model: "Model", apiKey: "API key", apiKeyHint: "Disimpan terenkripsi di database Viper Pro.",
  keyFromEnv: "API key sudah tersedia di konfigurasi server. Kosongkan bila tidak ingin menggantinya.",
  keySaved: "API key tersimpan sebelumnya.",
  next: "Lanjut", back: "Kembali", finish: "Selesai & mulai chat", working: "Memproses…",
  summaryTitle: "Periksa sebelum selesai", summaryOwner: "Pemilik", summaryModel: "Model", summaryDatabase: "Database",
  summaryPython: "Python", ready: "siap", unavailable: "tidak tersedia",
  checkingKey: "Memeriksa API key ke penyedia…",
  loginTitle: "Masuk ke Viper Pro", loginSubmit: "Masuk", loginFailed: "Username atau password salah.",
  tooMany: (seconds: number) => `Terlalu banyak percobaan. Coba lagi dalam ${Math.ceil(seconds / 60)} menit.`,
  sessionEnded: "Sesi berakhir. Silakan masuk kembali.", serverDown: "Server Viper Pro belum bisa dihubungi. Pastikan launcher berjalan.",
  setupDone: "Viper Pro sudah disiapkan. Silakan masuk.", genericError: "Terjadi kesalahan. Coba lagi.",
};
export type AuthLabels = { readonly [K in keyof typeof authId]: (typeof authId)[K] };

export const authEn: AuthLabels = {
  setupTitle: "Welcome to Viper Pro", setupSubtitle: "Set up the owner account and the AI model. You only do this once.",
  stepAccount: "Account", stepModel: "AI model", stepDone: "Done",
  code: "Setup code", codeHint: "Shown in the launcher terminal (valid for 30 minutes).",
  displayName: "Display name", username: "Username", usernameHint: "3–32 lowercase letters, digits, dot, _ or -.",
  password: "Password", passwordHint: "At least 8 characters.", passwordConfirm: "Repeat password", passwordMismatch: "Passwords do not match.",
  provider: "Model provider", model: "Model", apiKey: "API key", apiKeyHint: "Stored encrypted in the Viper Pro database.",
  keyFromEnv: "An API key is already configured on the server. Leave empty to keep it.",
  keySaved: "An API key was saved before.",
  next: "Next", back: "Back", finish: "Finish & start chatting", working: "Working…",
  summaryTitle: "Check before finishing", summaryOwner: "Owner", summaryModel: "Model", summaryDatabase: "Database",
  summaryPython: "Python", ready: "ready", unavailable: "unavailable",
  checkingKey: "Checking the API key with the provider…",
  loginTitle: "Sign in to Viper Pro", loginSubmit: "Sign in", loginFailed: "Wrong username or password.",
  tooMany: (seconds: number) => `Too many attempts. Try again in ${Math.ceil(seconds / 60)} min.`,
  sessionEnded: "Your session ended. Please sign in again.", serverDown: "The Viper Pro server is not reachable. Make sure the launcher is running.",
  setupDone: "Viper Pro is already set up. Please sign in.", genericError: "Something went wrong. Please try again.",
};
