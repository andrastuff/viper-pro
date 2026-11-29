"use client";

import * as React from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmModal } from "@/components/ui/modal";
import { googleApi, type GoogleAccount, type GoogleStatus } from "@/lib/plugins/google-api";
import { useI18n } from "@/lib/i18n";
import { pluginLabels } from "./plugin-labels";

/** The Google accounts connected to this Viper account: which is the default, and disconnecting one at a time. */
export function GoogleAccounts({ accounts, onChange }: { readonly accounts: readonly GoogleAccount[]; readonly onChange: (status: GoogleStatus) => void }) {
  const { locale } = useI18n();
  const l = pluginLabels(locale);
  const [removing, setRemoving] = React.useState<string | null>(null);
  const apply = async (request: Promise<{ ok: boolean; data?: GoogleStatus }>) => {
    const result = await request;
    if (result.ok && result.data) onChange(result.data);
  };
  if (accounts.length === 0) return null;
  return (
    <section aria-label={l.accountsTitle} className="grid gap-2">
      <div>
        <h3 className="text-sm font-semibold">{l.accountsTitle}</h3>
        <p className="text-xs text-muted-foreground">{l.accountsHint}</p>
      </div>
      <ul className="divide-y divide-border/70 overflow-hidden rounded-2xl border border-border/80">
        {accounts.map((account) => (
          <li key={account.email ?? "unknown"} className="flex items-center gap-2 px-4 py-2.5 text-sm">
            <span className="min-w-0 flex-1 truncate font-medium">{account.email ?? "—"}</span>
            {account.isDefault ? (
              <span className="rounded-full bg-[var(--brand-viper)]/10 px-2 py-0.5 text-[11px] font-medium text-[var(--brand-viper)]">{l.defaultBadge}</span>
            ) : account.email ? (
              <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={() => void apply(googleApi.setDefault(account.email!))}>{l.makeDefault}</Button>
            ) : null}
            <Button type="button" variant="ghost" size="sm" aria-label={`${l.disconnectAccount}: ${account.email ?? ""}`}
              className="size-7 p-0 text-muted-foreground hover:text-destructive" onClick={() => setRemoving(account.email ?? "")}>
              <Trash2 className="size-3.5" />
            </Button>
          </li>
        ))}
      </ul>
      <ConfirmModal open={removing !== null} onClose={() => setRemoving(null)} title={l.disconnectAccount}
        description={l.disconnectAccountConfirm(removing ?? "")} confirmLabel={l.disconnect} cancelLabel={l.cancel}
        onConfirm={() => { const email = removing; setRemoving(null); if (email !== null) void apply(googleApi.disconnect(email || undefined)); }} />
    </section>
  );
}
