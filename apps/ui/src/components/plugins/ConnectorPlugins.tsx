"use client";

import * as React from "react";
import { PluginGroup, PluginList, PluginRow } from "./plugin-ui";
import { CredentialVaultIcon, DiscordLogo, NotionLogo, PostgreSqlLogo, SpotifyLogo } from "./BrandIcons";

export interface ConnectorPluginConfig {
  readonly id: string;
  readonly name: string;
  readonly desc: string;
  readonly category: "dev" | "productivity" | "social";
  readonly icon: React.ComponentType<{ readonly className?: string }>;
}

const PLUGINS: readonly ConnectorPluginConfig[] = [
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
    <PluginGroup title="Konektor Bawaan (Segera Hadir)"
      description="Sementara, pakai Server MCP.">
      <PluginList>
        {PLUGINS.map((plugin) => (
          <RoadmapCard key={plugin.id} plugin={plugin} />
        ))}
      </PluginList>
    </PluginGroup>
  );
}

function RoadmapCard({ plugin }: { readonly plugin: ConnectorPluginConfig }) {
  const Icon = plugin.icon;
  return <PluginRow logo={<Icon />} name={plugin.name} detail={plugin.desc} state="soon" stateLabel="Segera Hadir" />;
}
