export const memoryId = {
  title: "Memori", description: "Preferensi yang Anda setujui. Viper mengambilnya saat relevan, bukan pada setiap pesan.",
  retention: "Menghapus memori menghentikan penggunaannya. Riwayat sumber dan audit mengikuti kebijakan retensi server.",
  add: "Tambah memori", edit: "Ubah", remove: "Hapus", save: "Simpan", cancel: "Batal", dismiss: "Abaikan",
  text: "Isi memori", search: "Cari memori", empty: "Belum ada memori yang sesuai.", loading: "Memuat memori…",
  more: "Masih ada catatan lain. Gunakan pencarian untuk mempersempit hasil.",
  suggestion: "Simpan sebagai preferensi?", pending: "Belum disimpan. Periksa dan ubah jika perlu.", saved: "Memori tersimpan",
  deleteTitle: "Hapus memori ini?", deleteDesc: "Viper tidak akan mengambil catatan ini lagi.",
  error: "Memori belum dapat diproses. Coba lagi.", conflict: "Memori sudah berubah. Muat ulang sebelum mencoba lagi.",
  unavailable: "Memori tidak tersedia pada server ini.", auth: "Sesi berakhir. Masuk kembali untuk mengelola memori.",
  invalid: "Isi memori wajib diisi, maksimal 8 KB.", reload: "Muat ulang",
};
export type MemoryLabels = { readonly [K in keyof typeof memoryId]: string };
export const memoryEn: MemoryLabels = {
  title: "Memory", description: "Preferences you approve. Viper retrieves them when relevant, rather than with every message.",
  retention: "Deleting a memory stops its retrieval. Source history and audit follow the server retention policy.",
  add: "Add memory", edit: "Edit", remove: "Delete", save: "Save", cancel: "Cancel", dismiss: "Dismiss",
  text: "Memory text", search: "Search memory", empty: "No matching memories yet.", loading: "Loading memory…",
  more: "More notes are available. Search to narrow the results.",
  suggestion: "Save as a preference?", pending: "Not saved yet. Review and edit if needed.", saved: "Memory saved",
  deleteTitle: "Delete this memory?", deleteDesc: "Viper will no longer retrieve this note.",
  error: "Memory could not be processed. Try again.", conflict: "This memory changed. Reload before trying again.",
  unavailable: "Memory is unavailable on this server.", auth: "Session expired. Sign in again to manage memory.",
  invalid: "Enter memory text, up to 8 KB.", reload: "Reload",
};
