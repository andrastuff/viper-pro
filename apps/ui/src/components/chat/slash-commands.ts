export interface SlashCommand {
  readonly id: string;
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly label: string;
  readonly description: string;
  readonly category: "system" | "session" | "config";
  readonly iconName: "activity" | "plus" | "trash" | "sparkles" | "puzzle" | "bot" | "zap" | "shield" | "help";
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
    id: "clear",
    name: "/clear",
    aliases: ["/clean"],
    label: "Bersihkan Layar",
    description: "Bersihkan riwayat percakapan di layar saat ini",
    category: "session",
    iconName: "trash",
  },
  {
    id: "skills",
    name: "/skills",
    aliases: ["/skill"],
    label: "Katalog Skills",
    description: "Buka katalog kemampuan & skills Viper Pro",
    category: "config",
    iconName: "sparkles",
  },
  {
    id: "plugins",
    name: "/plugins",
    aliases: ["/plugin"],
    label: "Kelola Plugin",
    description: "Buka pengaturan plugin (Claude Code, Google Workspace, Telegram)",
    category: "config",
    iconName: "puzzle",
  },
  {
    id: "model",
    name: "/model",
    aliases: ["/models"],
    label: "Pilih Model AI",
    description: "Buka pengaturan atau ganti model AI yang digunakan",
    category: "config",
    iconName: "bot",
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
    aliases: ["/selalu-izinkan", "/auto"],
    label: "Selalu Izinkan",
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
  },
];

export function findMatchingCommands(input: string): readonly SlashCommand[] {
  const trimmed = input.trim();
  if (!trimmed.startsWith("/")) return [];
  const query = trimmed.slice(1).toLowerCase().split(/\s+/)[0];
  if (query === "") return SLASH_COMMANDS;
  return SLASH_COMMANDS.filter((cmd) => {
    const nameMatch = cmd.name.slice(1).startsWith(query);
    const aliasMatch = cmd.aliases?.some((a) => a.slice(1).startsWith(query)) ?? false;
    const labelMatch = cmd.label.toLowerCase().includes(query);
    return nameMatch || aliasMatch || labelMatch;
  });
}

export function matchExactCommand(input: string): SlashCommand | undefined {
  const token = input.trim().split(/\s+/)[0].toLowerCase();
  if (!token.startsWith("/")) return undefined;
  return SLASH_COMMANDS.find((cmd) => cmd.name === token || cmd.aliases?.includes(token));
}
