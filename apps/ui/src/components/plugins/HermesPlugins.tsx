"use client";

import * as React from "react";
import { Plus, Settings2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { CredentialVaultIcon, DiscordLogo, GitHubLogo, NotionLogo, PostgreSqlLogo, SpotifyLogo } from "./BrandIcons";
import { HermesConfigDialog } from "./HermesConfigDialog";

export interface HermesPluginConfig {
  readonly id: string;
  readonly name: string;
  readonly desc: string;
  readonly category: "dev" | "productivity" | "social";
  readonly icon: React.ComponentType<{ readonly className?: string }>;
  readonly placeholder: string;
  readonly hint: string;
}

const PLUGINS: readonly HermesPluginConfig[] = [
  {
    id: "github",
    name: "GitHub",
    desc: "Review code, kelola pull request, commit, dan issue repositori",
    category: "dev",
    icon: GitHubLogo,
    placeholder: "ghp_... atau github_pat_...",
    hint: "Personal Access Token dengan akses repo & issues",
  },
  {
    id: "database",
    name: "Database (PostgreSQL)",
    desc: "Query data, inspeksi skema tabel, dan audit performa query",
    category: "dev",
    icon: PostgreSqlLogo,
    placeholder: "postgresql://user:pass@localhost:5432/dbname",
    hint: "Koneksi database PostgreSQL (tersimpan aman di local vault)",
  },
  {
    id: "discord",
    name: "Discord",
    desc: "Kirim ringkasan, alert run, dan pesan ke channel Discord",
    category: "social",
    icon: DiscordLogo,
    placeholder: "https://discord.com/api/webhooks/...",
    hint: "Discord Webhook URL dari Server Settings → Integrations",
  },
  {
    id: "notion",
    name: "Notion",
    desc: "Sinkronisasi dokumen halaman, workspace, dan database Notion",
    category: "productivity",
    icon: NotionLogo,
    placeholder: "ntn_... atau secret_...",
    hint: "Internal Integration Secret dari developers.notion.com",
  },
  {
    id: "spotify",
    name: "Spotify",
    desc: "Kontrol pemutar musik, cari track, dan buat playlist otomatis",
    category: "productivity",
    icon: SpotifyLogo,
    placeholder: "Spotify Client ID / Refresh Token",
    hint: "Spotify Developer App Client ID untuk kontrol playback",
  },
  {
    id: "vault",
    name: "Credential Vault",
    desc: "Penyimpanan kunci API & token terenkripsi lokal (Hermes AES-256)",
    category: "productivity",
    icon: CredentialVaultIcon,
    placeholder: "Master Encryption Passphrase",
    hint: "Mengamankan kredensial lokal tanpa sinkronisasi cloud",
  },
];

const STORAGE_KEY = "viper:hermes-plugins";

function loadConnections(): Record<string, string> {
  try {
    const saved = typeof window !== "undefined" ? localStorage.getItem(STORAGE_KEY) : null;
    return saved ? (JSON.parse(saved) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function HermesPlugins() {
  const [activeDialog, setActiveDialog] = React.useState<HermesPluginConfig | null>(null);
  const [connections, setConnections] = React.useState<Record<string, string>>(loadConnections);

  const saveConnection = (id: string, value: string) => {
    const updated = { ...connections, [id]: value };
    setConnections(updated);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(updated)); } catch { /* ignore */ }
  };

  const removeConnection = (id: string) => {
    const updated = { ...connections };
    delete updated[id];
    setConnections(updated);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(updated)); } catch { /* ignore */ }
  };

  const devPlugins = PLUGINS.filter((p) => p.category === "dev");
  const otherPlugins = PLUGINS.filter((p) => p.category !== "dev");

  return (
    <>
      <PluginGroup
        title="Developer & Data (Hermes)"
        desc="Integrasi repositori kode, kontrol versi, dan database PostgreSQL."
        plugins={devPlugins}
        connections={connections}
        onOpen={(p) => setActiveDialog(p)}
      />
      <PluginGroup
        title="Produktivitas, Media & Keamanan (Hermes)"
        desc="Konektor workspace, bot notifikasi, pemutar media, dan encrypted credential vault."
        plugins={otherPlugins}
        connections={connections}
        onOpen={(p) => setActiveDialog(p)}
      />
      {activeDialog ? (
        <HermesConfigDialog
          plugin={activeDialog}
          currentValue={connections[activeDialog.id] ?? ""}
          onClose={() => setActiveDialog(null)}
          onSave={(val) => { saveConnection(activeDialog.id, val); setActiveDialog(null); }}
          onDisconnect={() => { removeConnection(activeDialog.id); setActiveDialog(null); }}
        />
      ) : null}
    </>
  );
}

function PluginGroup({
  title,
  desc,
  plugins,
  connections,
  onOpen,
}: {
  readonly title: string;
  readonly desc: string;
  readonly plugins: readonly HermesPluginConfig[];
  readonly connections: Record<string, string>;
  readonly onOpen: (plugin: HermesPluginConfig) => void;
}) {
  return (
    <div className="mt-6">
      <div className="mb-3">
        <div className="text-sm font-semibold text-foreground">{title}</div>
        <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{desc}</p>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2">
        {plugins.map((plugin) => (
          <PluginCard
            key={plugin.id}
            plugin={plugin}
            connected={Boolean(connections[plugin.id])}
            onOpen={() => onOpen(plugin)}
          />
        ))}
      </ul>
    </div>
  );
}

function PluginCard({
  plugin,
  connected,
  onOpen,
}: {
  readonly plugin: HermesPluginConfig;
  readonly connected: boolean;
  readonly onOpen: () => void;
}) {
  const Icon = plugin.icon;
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-label={`${plugin.name}: ${connected ? "Kelola" : "Hubungkan"}`}
        className="group flex w-full items-center gap-3 rounded-2xl border border-border/70 bg-card/60 p-3 text-left transition-colors hover:border-input hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--brand-viper)]/15"
      >
        <span
          aria-hidden
          className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-background shadow-xs ring-1 ring-border/60"
        >
          <Icon className="size-6 shrink-0" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="block truncate text-sm font-semibold">{plugin.name}</span>
            {connected ? (
              <span className="rounded-full bg-emerald-500/10 px-1.5 py-0.2 font-mono text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                AKTIF
              </span>
            ) : null}
          </span>
          <span className="block truncate text-xs text-muted-foreground">{plugin.desc}</span>
        </span>
        <span
          aria-hidden
          className={cn(
            "flex size-8 shrink-0 items-center justify-center rounded-full transition-colors",
            connected
              ? "text-emerald-600 dark:text-emerald-400"
              : "text-muted-foreground group-hover:bg-background group-hover:text-foreground",
          )}
        >
          {connected ? <Settings2 className="size-4" /> : <Plus className="size-5" />}
        </span>
      </button>
    </li>
  );
}
