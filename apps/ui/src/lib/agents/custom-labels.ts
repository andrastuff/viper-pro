/** Labels of the agent builder (id/en). */
const id = {
  title: "Agen saya", intro: "Buat agen dengan peran, alat, dan bot Telegram sendiri. Prompt dasar Viper tetap berlaku di bawah penegasan agen.",
  create: "Buat agen", empty: "Belum ada agen.", edit: "Ubah", remove: "Hapus", save: "Simpan", cancel: "Batal", close: "Tutup", failed: "Operasi gagal.",
  template: "Mulai dari", blank: "Agen kosong", fileFailed: "File tidak bisa diunduh. Minta agen membuatnya lagi.",
  name: "Nama agen", role: "Penegasan agen", rolePlaceholder: "Contoh: Kamu asisten HR. Jawab pertanyaan cuti dengan singkat dan sopan.",
  ownPrompt: "Hanya pakai penegasan ini", ownPromptHint: "Tanpa prompt dasar Viper, info server, catatan workspace, dan memori. Cocok untuk bot grup yang tugasnya sempit.",
  model: "Model", tiers: { parent: "Sama dengan Viper", fast: "Cepat", balanced: "Seimbang", deep: "Mendalam" },
  tools: "Alat", search: "Cari alat", chosen: (n: number) => `${n} dipilih`, host: "akses server", none: "Tidak ada alat yang cocok.",
  hostWarning: "Ada alat dengan akses server yang dicentang. Siapa pun yang boleh memakai agen ini, termasuk anggota grup, bisa menjalankan aksi di server lewat agen.",
  subAgents: "Sub-agent", subAgentsHint: "Sub-agent tidak pernah mendapat alat yang tidak dimiliki agen ini. Tambah pilihan di Tim agen.",
  groups: "Semua anggota grup boleh memakai bot", groupsHint: "Berlaku di grup yang Anda aktifkan dengan /aktifkan.",
  removeTitle: "Hapus agen?", removeText: (name: string) => `Bot ${name} berhenti dan aksesnya dicabut. Riwayat dan filenya tetap tersimpan di server.`,
  telegram: "Telegram", token: "Token bot dari @BotFather", connect: "Hubungkan", disconnect: "Putuskan", connectedAs: (bot: string) => `Terhubung sebagai @${bot}`,
  pair: "Buat tautan Start", openBot: "Buka bot dan tekan Start", notPaired: "Belum ada pemilik chat. Buat tautan, lalu tekan Start di Telegram.",
  paired: (user: string) => `Pengendali bot: ${user}`, refresh: "Muat ulang", users: "User ID lain yang boleh chat langsung (pisahkan dengan koma)", saveUsers: "Simpan pengguna", badUsers: "User ID harus berupa angka.",
  test: "Coba chat", message: "Pesan", send: "Kirim", working: "Agen bekerja…", stop: "Hentikan", you: "Anda", approve: "Setujui", reject: "Tolak",
  wants: (tool: string) => `Agen meminta izin memakai ${tool}`, ended: (status: string) => `Berhenti dengan status ${status}.`,
};
export type CustomAgentLabels = typeof id;
const en: CustomAgentLabels = {
  title: "My agents", intro: "Build agents with their own role, tools and Telegram bot. Viper's base prompt stays in place under the agent role.",
  create: "Create agent", empty: "No agents yet.", edit: "Edit", remove: "Delete", save: "Save", cancel: "Cancel", close: "Close", failed: "Operation failed.",
  template: "Start from", blank: "Blank agent", fileFailed: "The file could not be downloaded. Ask the agent to make it again.",
  name: "Agent name", role: "Agent role", rolePlaceholder: "Example: You are an HR assistant. Answer leave questions briefly and politely.",
  ownPrompt: "Use only this role", ownPromptHint: "Without Viper's base prompt, server details, workspace notes and memory. Suits a group bot with a narrow job.",
  model: "Model", tiers: { parent: "Same as Viper", fast: "Fast", balanced: "Balanced", deep: "Deep" },
  tools: "Tools", search: "Search tools", chosen: n => `${n} selected`, host: "server access", none: "No matching tools.",
  hostWarning: "A tool with server access is ticked. Anyone allowed to use this agent, including group members, can act on the server through it.",
  subAgents: "Sub-agents", subAgentsHint: "A sub-agent never gets a tool this agent lacks. Add choices in Agent team.",
  groups: "Every group member may use the bot", groupsHint: "Applies to groups you activate with /aktifkan.",
  removeTitle: "Delete agent?", removeText: name => `The bot of ${name} stops and its access is revoked. Its history and files stay on the server.`,
  telegram: "Telegram", token: "Bot token from @BotFather", connect: "Connect", disconnect: "Disconnect", connectedAs: bot => `Connected as @${bot}`,
  pair: "Create Start link", openBot: "Open the bot and press Start", notPaired: "The bot has no controller yet. Create a link, then press Start in Telegram.",
  paired: user => `Bot controller: ${user}`, refresh: "Refresh", users: "Other user IDs allowed to chat directly (comma separated)", saveUsers: "Save users", badUsers: "User IDs must be numbers.",
  test: "Try a chat", message: "Message", send: "Send", working: "The agent is working…", stop: "Stop", you: "You", approve: "Approve", reject: "Reject",
  wants: tool => `The agent asks to use ${tool}`, ended: status => `Stopped with status ${status}.`,
};
export const customAgentLabels = (locale: string) => locale === "id" ? id : en;
