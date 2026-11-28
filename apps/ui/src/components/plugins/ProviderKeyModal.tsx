"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { accountApi } from "@/lib/auth/account-api";
import { useI18n } from "@/lib/i18n";

export interface ProviderKeyTarget {
  readonly provider: "openai" | "deepseek";
  readonly title: string;
  readonly envName: string;
  /** Used only when the account catalog has no model for this provider (the API requires a model with every key save). */
  readonly fallbackModel: string;
}

type Status = { readonly kind: "idle" | "busy" } | { readonly kind: "ok" | "error"; readonly text: string };

/** Saves a provider API key through the account API. The server verifies the key against the provider before storing it. */
export function ProviderKeyModal({ target, open, onClose, onSaved }: {
  readonly target: ProviderKeyTarget;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}) {
  const { locale } = useI18n();
  const id = locale === "id";
  const [apiKey, setApiKey] = React.useState("");
  const [status, setStatus] = React.useState<Status>({ kind: "idle" });

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const key = apiKey.trim();
    if (!key) { setStatus({ kind: "error", text: id ? "Masukkan API key." : "Enter an API key." }); return; }
    setStatus({ kind: "busy" });
    const loaded = await accountApi.load();
    const known = loaded.ok ? loaded.data.model.providers.find((p) => p.id === target.provider)?.models[0]?.id : undefined;
    const result = await accountApi.saveModel({ provider: target.provider, model: known ?? target.fallbackModel, apiKey: key, keyOnly: true });
    if (!result.ok) { setStatus({ kind: "error", text: result.message || (id ? "Key ditolak atau server tidak terjangkau." : "Key rejected or server unreachable.") }); return; }
    setApiKey("");
    setStatus({ kind: "ok", text: id ? "Key valid dan tersimpan." : "Key verified and saved." });
    onSaved();
    onClose();
  };

  const busy = status.kind === "busy";
  return (
    <Modal open={open} onClose={onClose} title={target.title}
      description={id
        ? `Key diverifikasi ke ${target.title} sebelum disimpan. Alternatif: isi ${target.envName} di .env.`
        : `Key is verified with ${target.title} before saving. Alternatively, set ${target.envName} in .env.`}
      closeLabel={id ? "Tutup" : "Close"}
      footer={<Button type="submit" form={`key-${target.provider}`} size="sm" disabled={busy || !apiKey.trim()}>{busy ? (id ? "Memeriksa key…" : "Verifying key…") : (id ? "Simpan & tes" : "Save & test")}</Button>}>
      <form id={`key-${target.provider}`} onSubmit={submit} className="space-y-2">
        <label htmlFor={`key-input-${target.provider}`} className="block text-xs font-medium text-foreground/80">API key</label>
        <input id={`key-input-${target.provider}`} type="password" autoComplete="off" spellCheck={false} value={apiKey}
          onChange={(e) => setApiKey(e.target.value)} placeholder="sk-…"
          className="h-9 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        {status.kind === "error" || status.kind === "ok" ? (
          <p role="status" className={status.kind === "error" ? "text-xs text-destructive" : "text-xs text-emerald-600"}>{status.text}</p>
        ) : null}
      </form>
    </Modal>
  );
}
