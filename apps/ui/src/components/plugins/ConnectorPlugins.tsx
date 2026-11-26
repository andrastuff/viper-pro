"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { CredentialVaultIcon, DiscordLogo, GitHubLogo, NotionLogo, PostgreSqlLogo, SpotifyLogo } from "./BrandIcons";

export interface ConnectorPluginConfig {
  readonly id: string;
  readonly name: string;
  readonly desc: string;
  readonly category: "dev" | "productivity" | "social";
  readonly icon: React.ComponentType<{ readonly className?: string }>;
}

const PLUGINS: readonly ConnectorPluginConfig[] = [
  { id: "github", name: "GitHub", desc: "Review code, pull request, commit, dan issue", category: "dev", icon: GitHubLogo },
  { id: "database", name: "Database (PostgreSQL)", desc: "Query data dan inspeksi skema tabel", category: "dev", icon: PostgreSqlLogo },
  { id: "discord", name: "Discord", desc: "Kirim ringkasan dan notifikasi ke channel", category: "social", icon: DiscordLogo },
  { id: "notion", name: "Notion", desc: "Sinkronisasi halaman workspace dan database", category: "productivity", icon: NotionLogo },
  { id: "spotify", name: "Spotify", desc: "Kontrol pemutar musik dan playlist", category: "productivity", icon: SpotifyLogo },
  { id: "vault", name: "Credential Vault", desc: "Manajemen kredensial terenkripsi di server", category: "productivity", icon: CredentialVaultIcon },
];

const LEGACY_STORAGE_KEY = "viper:connector-plugins";

/** Preview catalog of upcoming built-in connectors (browser localStorage secrets removed). */
export function ConnectorPlugins() {
  React.useEffect(() => {
    try { localStorage.removeItem(LEGACY_STORAGE_KEY); } catch { /* ignore */ }
  }, []);

  return (
    <div className="mt-6">
      <div className="mb-3">
        <div className="text-sm font-semibold text-foreground">Konektor Bawaan (Segera Hadir)</div>
        <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
          Konektor bawaan ini sedang disiapkan agar terhubung aman ke backend. Untuk sekarang, gunakan <strong>External MCP Servers</strong> di atas untuk menghubungkan layanan tambahan.
        </p>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2">
        {PLUGINS.map((plugin) => (
          <RoadmapCard key={plugin.id} plugin={plugin} />
        ))}
      </ul>
    </div>
  );
}

function RoadmapCard({ plugin }: { readonly plugin: ConnectorPluginConfig }) {
  const Icon = plugin.icon;
  return (
    <li
      aria-label={`${plugin.name} (Segera Hadir)`}
      className={cn(
        "flex w-full items-center gap-3 rounded-2xl border border-border/60 bg-muted/20 p-3 text-left opacity-80",
      )}
    >
      <span
        aria-hidden
        className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-background shadow-xs ring-1 ring-border/60"
      >
        <Icon className="size-5 shrink-0" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="block truncate text-sm font-semibold text-foreground">{plugin.name}</span>
          <span className="shrink-0 rounded-full border border-border bg-background px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
            Segera Hadir
          </span>
        </span>
        <span className="block truncate text-xs text-muted-foreground">{plugin.desc}</span>
      </span>
    </li>
  );
}
