"use client";

import * as React from "react";
import { PluginBadge, PluginCard, PluginGroup } from "./plugin-ui";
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
    <PluginGroup title="Segera hadir" description="Konektor bawaan yang sedang disiapkan. Sementara itu, hubungkan layanan lewat Server MCP.">
      {PLUGINS.map((plugin) => {
        const Icon = plugin.icon;
        return (
          <div key={plugin.id} aria-label={plugin.name + " (Segera Hadir)"}>
            <PluginCard muted icon={<Icon />} name={plugin.name} badge={<PluginBadge tone="soon">Segera</PluginBadge>} detail={plugin.desc} />
          </div>
        );
      })}
    </PluginGroup>
  );
}
