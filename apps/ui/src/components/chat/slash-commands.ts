export interface SlashCommand {
  readonly id: string;
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly label: string;
  readonly labelEn?: string;
  readonly description: string;
  readonly descriptionEn?: string;
  readonly category: "system" | "session" | "config";
  readonly iconName: "activity" | "plus" | "trash" | "sparkles" | "puzzle" | "bot" | "zap" | "shield" | "help" | "gitfork" | "users" | "code" | "terminal" | "check" | "listtodo";
  readonly standaloneOnly?: boolean;
}

export const SLASH_COMMANDS: readonly SlashCommand[] = [
  {
    id: "status",
    name: "/status",
    aliases: ["/st", "/info"],
    label: "Status Sistem",
    labelEn: "System Status",
    description: "Lihat status runtime, model aktif, server, sandboxing & integrasi",
    descriptionEn: "Inspect runtime status, active model, server, and capabilities",
    category: "system",
    iconName: "activity",
    standaloneOnly: true,
  },
  {
    id: "new",
    name: "/new",
    aliases: ["/newroom", "/reset", "/room"],
    label: "Percakapan Baru",
    labelEn: "New Conversation",
    description: "Mulai sesi / room percakapan baru yang segar",
    descriptionEn: "Start a fresh chat conversation",
    category: "session",
    iconName: "plus",
  },
  {
    id: "split",
    name: "/split",
    aliases: ["/handoff", "/compact"],
    label: "Pecah ke Chat Baru (+ Konteks)",
    labelEn: "Split Chat (+ Context)",
    description: "Ringkas konteks terakhir secara hemat lalu lanjut ke chat baru",
    descriptionEn: "Summarize recent context and branch into a new chat",
    category: "session",
    iconName: "gitfork",
  },
  {
    id: "clear",
    name: "/clear",
    aliases: ["/clean"],
    label: "Bersihkan Layar",
    labelEn: "Clear Screen",
    description: "Bersihkan riwayat percakapan di layar saat ini",
    descriptionEn: "Clear chat messages from screen",
    category: "session",
    iconName: "trash",
  },
  {
    id: "agent",
    name: "/agent",
    aliases: ["/agen", "/subagent", "/agents"],
    label: "Tim Agen & Sub-Agent",
    labelEn: "Agents & Sub-Agents",
    description: "Buka pengaturan profil agen permanen & sub-agent",
    descriptionEn: "Manage permanent agent profiles and sub-agents",
    category: "config",
    iconName: "users",
    standaloneOnly: true,
  },
  {
    id: "delegation",
    name: "/delegation",
    aliases: ["/delegasi", "/sub"],
    label: "Delegasi Sub-Agent",
    labelEn: "Sub-Agent Delegation",
    description: "Toggle delegasi sub-agent: Otomatis / Mati",
    descriptionEn: "Toggle sub-agent delegation: Auto / Off",
    category: "config",
    iconName: "gitfork",
  },
  {
    id: "send-agent",
    name: "/send-agent",
    aliases: ["/kirim-agen", "/delegate"],
    label: "Kirim ke Agen",
    labelEn: "Send to Agent",
    description: "Kirim tugas ke salah satu agen permanen",
    descriptionEn: "Delegate task to a permanent agent",
    category: "config",
    iconName: "bot",
    standaloneOnly: true,
  },
  {
    id: "plan",
    name: "/plan",
    aliases: ["/planner", "/todo", "/roadmap"],
    label: "Dev Planner & Task",
    labelEn: "Dev Planner & Tasks",
    description: "Buka rencana pengembangan repo aktif untuk review & eksekusi langsung",
    descriptionEn: "Open dev planner of active repo to review & execute tasks directly",
    category: "config",
    iconName: "listtodo",
    standaloneOnly: true,
  },
  {
    id: "skills",
    name: "/skills",
    aliases: ["/skill"],
    label: "Katalog Skills",
    labelEn: "Skills Catalog",
    description: "Buka katalog kemampuan & skills Viper Pro",
    descriptionEn: "Browse available skills and capabilities",
    category: "config",
    iconName: "sparkles",
    standaloneOnly: true,
  },
  {
    id: "plugins",
    name: "/plugins",
    aliases: ["/plugin"],
    label: "Kelola Plugin",
    labelEn: "Manage Plugins",
    description: "Buka pengaturan plugin (Claude Pro, Google Workspace, Telegram)",
    descriptionEn: "Configure integrations (Claude Pro, Google Workspace, Telegram)",
    category: "config",
    iconName: "puzzle",
    standaloneOnly: true,
  },
  {
    id: "model",
    name: "/model",
    aliases: ["/models"],
    label: "Pilih Model AI",
    labelEn: "Select AI Model",
    description: "Buka pengaturan atau ganti model AI yang digunakan",
    descriptionEn: "Configure or switch active AI model",
    category: "config",
    iconName: "bot",
    standaloneOnly: true,
  },
  {
    id: "mode",
    name: "/mode",
    aliases: ["/effort"],
    label: "Mode Penalaran",
    labelEn: "Reasoning Effort",
    description: "Ganti tingkat berpikir: Cepat (Low), Seimbang (Medium), Mendalam (High)",
    descriptionEn: "Set thinking effort: Low, Medium, or High",
    category: "config",
    iconName: "zap",
  },
  {
    id: "allow",
    name: "/allow",
    aliases: ["/selalu-izinkan", "/auto", "/approval"],
    label: "Persetujuan Alat",
    labelEn: "Tool Approvals",
    description: "Toggle mode persetujuan alat: Selalu Izinkan / Tanya Dulu",
    descriptionEn: "Toggle tool approvals: Always Allow / Ask First",
    category: "config",
    iconName: "shield",
  },
  {
    id: "help",
    name: "/help",
    aliases: ["/?", "/commands"],
    label: "Bantuan Perintah",
    labelEn: "Help & Commands",
    description: "Tampilkan panduan dan daftar semua perintah slash yang tersedia",
    descriptionEn: "Show guide and list of all available slash commands",
    category: "system",
    iconName: "help",
    standaloneOnly: true,
  },
  {
    id: "editor",
    name: "/editor",
    aliases: ["/code", "/edit"],
    label: "Editor Kode IDE",
    labelEn: "IDE Code Editor",
    description: "Buka editor kode interaktif untuk membaca dan mengubah file workspace",
    descriptionEn: "Open interactive code editor to view and edit workspace files",
    category: "system",
    iconName: "code",
    standaloneOnly: true,
  },
  {
    id: "terminal",
    name: "/terminal",
    aliases: ["/sh", "/bash", "/term"],
    label: "Terminal Interaktif",
    labelEn: "Interactive Terminal",
    description: "Buka panel terminal shell untuk menjalankan perintah workspace",
    descriptionEn: "Open shell terminal panel to run workspace commands",
    category: "system",
    iconName: "terminal",
    standaloneOnly: true,
  },
  {
    id: "diagnostics",
    name: "/diagnostics",
    aliases: ["/check", "/lint"],
    label: "Diagnostik Kualitas Kode",
    labelEn: "Code Diagnostics",
    description: "Periksa kesalahan typecheck TypeScript, ESLint, dan status unit test",
    descriptionEn: "Check TypeScript typecheck, ESLint, and test status",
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
