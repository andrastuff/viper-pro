"use client";

import * as React from "react";
import { Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CheckRow, Field, FormFooter, FormGroup, FormGroups, FormStatus, QuickFill, TextArea, TextInput } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import type { SaveMcpServerInput } from "@/lib/plugins/mcp-api";

interface McpAddDialogProps {
  readonly open: boolean;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onSave: (input: SaveMcpServerInput) => Promise<boolean>;
}

const PRESETS = [
  { label: "Catatan Lokal", id: "catatan", url: "http://127.0.0.1:7001/mcp", tools: "note_list, note_read" },
  { label: "Layanan HTTPS", id: "layanan", url: "https://mcp.contoh.com/sse", tools: "search_docs, read_item" },
] as const;

function sanitizeSlug(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12);
}

function parseToolsList(raw: string): string[] {
  return raw.split(/[\n,]+/).map((t) => t.trim()).filter(Boolean);
}

function validateForm(id: string, url: string, tools: string[]): string | null {
  if (!/^[a-z][a-z0-9]{0,11}$/.test(id)) return "Nama singkat harus diawali huruf kecil (maks. 12 huruf/angka).";
  if (!url.startsWith("https://") && !/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\b/i.test(url)) {
    return "Alamat server wajib HTTPS (atau http://localhost / 127.0.0.1 untuk server lokal).";
  }
  if (tools.length === 0) return "Isi minimal 1 nama alat/tool yang diizinkan.";
  return null;
}

interface McpDraft { id: string; url: string; tools: string; readOnly: boolean }
const EMPTY: McpDraft = { id: "", url: "", tools: "", readOnly: true };

function McpFields({ draft, patch }: { readonly draft: McpDraft; readonly patch: (next: Partial<McpDraft>) => void }) {
  const slug = sanitizeSlug(draft.id);
  const slugHint = draft.id && slug !== draft.id ? `Disimpan sebagai "${slug || "…"}".` : "Huruf kecil dan angka, maks. 12 karakter.";
  return (
    <FormGroups>
      <FormGroup>
        <Field id="mcp-name" label="Nama Singkat Layanan" hint={slugHint}>
          <TextInput id="mcp-name" value={draft.id} onChange={(e) => patch({ id: e.target.value })} placeholder="misal: catatan atau jira" autoComplete="off" />
        </Field>
        <Field id="mcp-url" label="Alamat Server (URL)" hint="HTTPS, atau http://localhost untuk server di komputer ini.">
          <TextInput id="mcp-url" type="url" inputMode="url" value={draft.url} onChange={(e) => patch({ url: e.target.value })} placeholder="https://mcp.domain.com/mcp" autoComplete="off" />
        </Field>
      </FormGroup>
      <FormGroup>
        <Field id="mcp-tools" label="Alat yang Diizinkan" hint="Pisahkan dengan koma atau baris baru. Hanya alat ini yang bisa dipakai Viper.">
          <TextArea id="mcp-tools" rows={2} value={draft.tools} onChange={(e) => patch({ tools: e.target.value })} placeholder="note_list, note_read" className="font-mono text-[13px]" />
        </Field>
        <CheckRow checked={draft.readOnly} onChange={(readOnly) => patch({ readOnly })} title="Mode aman (baca saja)"
          description="Alat dijalankan langsung tanpa persetujuan karena tidak mengubah data. Hilangkan centang bila alat bisa mengubah atau menghapus data." />
      </FormGroup>
    </FormGroups>
  );
}

/** Connect an external service (MCP server) without editing configuration files; shared settings-dialog form kit. */
export function McpAddDialog({ open, busy, onClose, onSave }: McpAddDialogProps) {
  const [draft, setDraft] = React.useState<McpDraft>(EMPTY);
  const [error, setError] = React.useState<string | null>(null);
  const patch = (next: Partial<McpDraft>) => { setDraft((current) => ({ ...current, ...next })); setError(null); };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const id = sanitizeSlug(draft.id), url = draft.url.trim(), tools = parseToolsList(draft.tools);
    const problem = validateForm(id, url, tools);
    if (problem) { setError(problem); return; }
    const ok = await onSave({ id, url, allow: tools, readOnly: draft.readOnly ? tools : [], roles: ["owner"], authKind: "none" });
    if (ok) { setDraft(EMPTY); onClose(); }
  };

  return (
    <Modal open={open} onClose={onClose} title="Tambah Layanan MCP" description="Hubungkan layanan eksternal agar alatnya bisa dipakai Viper."
      closeLabel="Tutup" className="max-h-[calc(100dvh-2rem)] max-w-md overflow-y-auto">
      <form onSubmit={(event) => void handleSubmit(event)} className="space-y-5 pt-2" noValidate>
        <QuickFill label="Isi contoh:" items={PRESETS.map((preset) => ({ label: preset.label,
          onPick: () => patch({ id: preset.id, url: preset.url, tools: preset.tools }) }))} />
        <McpFields draft={draft} patch={patch} />
        {error ? <FormStatus tone="error">{error}</FormStatus> : null}
        <FormFooter>
          <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={busy}>Batal</Button>
          <Button type="submit" size="sm" disabled={busy}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />} Simpan Layanan
          </Button>
        </FormFooter>
      </form>
    </Modal>
  );
}
