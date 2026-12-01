"use client";

import * as React from "react";
import { Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FormFooter, FormGroup, FormStatus, TextInput } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import type { SaveMcpServerInput } from "@/lib/plugins/mcp-api";

/**
 * Add a custom MCP connector the standard way: a name and the server URL. The server's tools are discovered after
 * saving (every tool is offered; tools the server marks read-only run without approval, the rest ask first) and can be
 * switched off per tool. Login for OAuth-protected servers is the next step (PLAN: MCP OAuth).
 */
export interface McpConnectDialogProps {
  readonly open: boolean;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onSave: (input: SaveMcpServerInput) => Promise<boolean>;
}

/** A short id from the name: lower-case letters and digits, starting with a letter, at most 12. */
export function connectorId(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/^[0-9]+/, "").slice(0, 12);
}

export function connectorProblem(id: string, url: string): string | null {
  if (!id) return "Isi nama layanan (huruf atau angka).";
  let parsed: URL;
  try { parsed = new URL(url); } catch { return "Alamat server harus URL lengkap, misalnya https://mcp.domain.com/mcp."; }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback)) return "Alamat server wajib HTTPS (atau http://localhost untuk server di komputer ini).";
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return "Alamat server tidak boleh berisi login, parameter (?) atau #.";
  return null;
}

export function McpConnectDialog({ open, busy, onClose, onSave }: McpConnectDialogProps) {
  const [name, setName] = React.useState("");
  const [url, setUrl] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const id = connectorId(name);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const problem = connectorProblem(id, url.trim());
    if (problem) { setError(problem); return; }
    if (await onSave({ id, url: url.trim() })) { setName(""); setUrl(""); setError(null); onClose(); }
  };

  return (
    <Modal open={open} onClose={onClose} title="Tambah konektor MCP" description="Hubungkan server MCP remote. Daftar alatnya diambil otomatis dari server."
      closeLabel="Tutup" className="max-h-[calc(100dvh-2rem)] max-w-md overflow-y-auto">
      <form onSubmit={(event) => void submit(event)} className="space-y-5 pt-2" noValidate>
        <FormGroup>
          <Field id="mcp-name" label="Nama" hint={name && id !== name ? `Disimpan sebagai "${id || "…"}".` : "Contoh: cloudflare, notion, jira."}>
            <TextInput id="mcp-name" value={name} onChange={(e) => { setName(e.target.value); setError(null); }} placeholder="cloudflare" autoComplete="off" />
          </Field>
          <Field id="mcp-url" label="URL server MCP remote">
            <TextInput id="mcp-url" type="url" inputMode="url" value={url} onChange={(e) => { setUrl(e.target.value); setError(null); }}
              placeholder="https://mcp.domain.com/mcp" autoComplete="off" spellCheck={false} />
          </Field>
        </FormGroup>
        <p className="text-xs leading-5 text-muted-foreground">
          Hanya hubungkan server yang Anda percaya. Alat yang ditandai server sebagai baca-saja berjalan langsung; alat lain meminta persetujuan Anda.
        </p>
        {error ? <FormStatus tone="error">{error}</FormStatus> : null}
        <FormFooter>
          <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={busy}>Batal</Button>
          <Button type="submit" size="sm" disabled={busy}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />} Tambah
          </Button>
        </FormFooter>
      </form>
    </Modal>
  );
}
