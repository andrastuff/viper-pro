export interface SlashCommand {
  readonly id: string;
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly label: string;
  readonly description: string;
  readonly category: "system" | "session" | "config";
  readonly iconName: "activity" | "plus" | "trash" | "sparkles" | "puzzle" | "bot" | "zap" | "shield" | "help" | "gitfork" | "users" | "code" | "terminal" | "check";
  readonly standaloneOnly?: boolean;
}

export const SLASH_COMMANDS: readonly SlashCommand[] = [
  {
    id: "status",
    name: "/status",
    aliases: ["/st", "/info"],
    label: "Status Sistem",
    description: "Lihat status runtime, model aktif, server, sandboxing & integrasi",
    category: "system",
    iconName: "activity",
    standaloneOnly: true,
  },
  {
    id: "new",
    name: "/new",
    aliases: ["/newroom", "/reset", "/room"],
    label: "Percakapan Baru",
    description: "Mulai sesi / room percakapan baru yang segar",
    category: "session",
    iconName: "plus",
  },
  {
    id: "split",
    name: "/split",
    aliases: ["/handoff", "/compact"],
    label: "Pecah ke Chat Baru (+ Konteks)",
    description: "Ringkas konteks terakhir secara hemat lalu lanjut ke chat baru",
    category: "session",
    iconName: "gitfork",
  },
  {
    id: "clear",
    name: "/clear",
    aliases: ["/clean"],
    label: "Bersihkan Layar",
    description: "Bersihkan riwayat percakapan di layar saat ini",
    category: "session",
    iconName: "trash",
  },
  {
    id: "agent",
    name: "/agent",
    aliases: ["/agen", "/subagent", "/agents"],
    label: "Tim Agen & Sub-Agent",
    description: "Buka pengaturan profil agen permanen & sub-agent",
    category: "config",
    iconName: "users",
    standaloneOnly: true,
  },
  {
    id: "delegation",
    name: "/delegation",
    aliases: ["/delegasi", "/sub"],
    label: "Delegasi Sub-Agent",
    description: "Toggle delegasi sub-agent: Otomatis / Mati",
    category: "config",
    iconName: "gitfork",
  },
  {
    id: "send-agent",
    name: "/send-agent",
    aliases: ["/kirim-agen", "/delegate"],
    label: "Kirim ke Agen",
    description: "Kirim tugas ke salah satu agen permanen",
    category: "config",
    iconName: "bot",
    standaloneOnly: true,
  },
  {
    id: "skills",
    name: "/skills",
    aliases: ["/skill"],
    label: "Katalog Skills",
    description: "Buka katalog kemampuan & skills Viper Pro",
    category: "config",
    iconName: "sparkles",
    standaloneOnly: true,
  },
  {
    id: "plugins",
    name: "/plugins",
    aliases: ["/plugin"],
    label: "Kelola Plugin",
    description: "Buka pengaturan plugin (Claude Pro, Google Workspace, Telegram)",
    category: "config",
    iconName: "puzzle",
    standaloneOnly: true,
  },
  {
    id: "model",
    name: "/model",
    aliases: ["/models"],
    label: "Pilih Model AI",
    description: "Buka pengaturan atau ganti model AI yang digunakan",
    category: "config",
    iconName: "bot",
    standaloneOnly: true,
  },
  {
    id: "mode",
    name: "/mode",
    aliases: ["/effort"],
    label: "Mode Penalaran",
    description: "Ganti tingkat berpikir: Cepat (Low), Seimbang (Medium), Mendalam (High)",
    category: "config",
    iconName: "zap",
  },
  {
    id: "allow",
    name: "/allow",
    aliases: ["/selalu-izinkan", "/auto", "/approval"],
    label: "Persetujuan Alat",
    description: "Toggle mode persetujuan alat: Selalu Izinkan / Tanya Dulu",
    category: "config",
    iconName: "shield",
  },
  {
    id: "help",
    name: "/help",
    aliases: ["/?", "/commands"],
    label: "Bantuan Perintah",
    description: "Tampilkan panduan dan daftar semua perintah slash yang tersedia",
    category: "system",
    iconName: "help",
    standaloneOnly: true,
  },
  {
    id: "editor",
    name: "/editor",
    aliases: ["/code", "/edit"],
    label: "Editor Kode IDE",
    description: "Buka editor kode interaktif untuk membaca dan mengubah file workspace",
    category: "system",
    iconName: "code",
    standaloneOnly: true,
  },
  {
    id: "terminal",
    name: "/terminal",
    aliases: ["/sh", "/bash", "/term"],
    label: "Terminal Interaktif",
    description: "Buka panel terminal shell untuk menjalankan perintah workspace",
    category: "system",
    iconName: "terminal",
    standaloneOnly: true,
  },
  {
    id: "diagnostics",
    name: "/diagnostics",
    aliases: ["/check", "/lint"],
    label: "Diagnostik Kualitas Kode",
    description: "Periksa kesalahan typecheck TypeScript, ESLint, dan status unit test",
    category: "system",
    iconName: "check",
    standaloneOnly: true,
  },
];

export function findMatchingCommands(input: string, includeStandalone = true): readonly SlashCommand[] {
  const trimmed = input.trim();
  if (!trimmed.startsWith("/") || /\s/.test(trimmed) || trimmed.startsWith("//")) return [];
  const pool = includeStandalone ? SLASH_COMMANDS : SLASH_COMMANDS.filter((c) => !c.standaloneOnly);
  const query = trimmed.slice(1).toLowerCase();
  if (query === "") return pool;
  return pool.filter((cmd) => {
    const nameMatch = cmd.name.slice(1).startsWith(query);
    const aliasMatch = cmd.aliases?.some((a) => a.slice(1).startsWith(query)) ?? false;
    const labelMatch = cmd.label.toLowerCase().includes(query);
    return nameMatch || aliasMatch || labelMatch;
  });
}

export function matchExactCommand(input: string, includeStandalone = true): SlashCommand | undefined {
  const trimmed = input.trim();
  if (!trimmed.startsWith("/") || /\s/.test(trimmed)) return undefined;
  const token = trimmed.toLowerCase();
  const pool = includeStandalone ? SLASH_COMMANDS : SLASH_COMMANDS.filter((c) => !c.standaloneOnly);
  return pool.find((cmd) => cmd.name === token || cmd.aliases?.includes(token));
}
