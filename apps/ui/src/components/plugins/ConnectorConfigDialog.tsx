"use client";

import * as React from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import type { ConnectorPluginConfig } from "./ConnectorPlugins";

export interface ConfigDialogProps {
  readonly plugin: ConnectorPluginConfig;
  readonly currentValue: string;
  readonly onClose: () => void;
  readonly onSave: (val: string) => void;
  readonly onDisconnect: () => void;
}

export function ConnectorConfigDialog({
  plugin,
  currentValue,
  onClose,
  onSave,
  onDisconnect,
}: ConfigDialogProps) {
  const [val, setVal] = React.useState(currentValue);
  const Icon = plugin.icon;

  return (
    <Modal open onClose={onClose} title={`Konfigurasi ${plugin.name}`} closeLabel="Tutup" className="max-w-md">
      <div className="space-y-4 pt-1">
        <div className="flex items-center gap-3">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-muted shadow-xs ring-1 ring-border/60">
            <Icon className="size-7" />
          </span>
          <div>
            <h3 className="text-sm font-semibold text-foreground">{plugin.name}</h3>
            <p className="text-xs text-muted-foreground">{plugin.desc}</p>
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="plugin-input" className="block text-xs font-medium text-foreground">
            Kredensial / Konfigurasi
          </label>
          <input
            id="plugin-input"
            type="password"
            value={val}
            onChange={(e) => setVal(e.target.value)}
            placeholder={plugin.placeholder}
            className="w-full rounded-xl border border-border/80 bg-background px-3 py-2 text-xs font-mono outline-none focus:border-[var(--brand-viper)] focus:ring-2 focus:ring-[var(--brand-viper)]/20"
          />
          <p className="text-[11px] text-muted-foreground">{plugin.hint}</p>
        </div>

        <DialogFooter
          connected={Boolean(currentValue)}
          disabled={val.trim() === ""}
          onClose={onClose}
          onSave={() => onSave(val.trim())}
          onDisconnect={onDisconnect}
        />
      </div>
    </Modal>
  );
}

function DialogFooter({
  connected,
  disabled,
  onClose,
  onSave,
  onDisconnect,
}: {
  readonly connected: boolean;
  readonly disabled: boolean;
  readonly onClose: () => void;
  readonly onSave: () => void;
  readonly onDisconnect: () => void;
}) {
  return (
    <div className="flex items-center justify-between border-t border-border/60 pt-3">
      {connected ? (
        <Button type="button" variant="ghost" size="sm" onClick={onDisconnect} className="text-destructive hover:bg-destructive/10">
          <Trash2 className="size-3.5 mr-1.5" />
          Putuskan
        </Button>
      ) : <div />}
      <div className="flex items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onClose}>
          Batal
        </Button>
        <Button type="button" size="sm" disabled={disabled} onClick={onSave} className="bg-[var(--brand-viper)] text-white hover:opacity-95">
          Simpan & Hubungkan
        </Button>
      </div>
    </div>
  );
}
