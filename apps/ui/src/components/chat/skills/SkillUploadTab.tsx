"use client";

import * as React from "react";
import { AlertCircle, CheckCircle2, Code2, FileText, FileUp, Link2, Loader2, Sparkles, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { browserSkills } from "@/lib/skills/service";
import { buildSkillMarkdown, previewSkillMarkdown } from "@/lib/skills/frontmatter-preview";

interface SkillUploadTabProps {
  readonly onUpload: (content: string, name?: string) => Promise<void>;
  readonly onImported?: () => void;
  readonly uploading: boolean;
  readonly error: string | null;
  readonly success: string | null;
}

const TEMPLATE_STARTER = `---
name: my-new-skill
description: Ringkasan singkat tugas atau kemampuan yang dimiliki skill ini.
version: 1.0.0
tags: [custom, workspace]
---

# SOP Penggunaan Skill

Jelaskan langkah-langkah kerja agen saat menjalankan skill ini.
`;

function Dropzone({ onFileLoaded }: { readonly onFileLoaded: (text: string) => void }) {
  const [dragOver, setDragOver] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const handleFile = async (file: File) => {
    try { onFileLoaded(await file.text()); } catch {}
  };
  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => { e.preventDefault(); setDragOver(false); if (e.dataTransfer.files[0]) void handleFile(e.dataTransfer.files[0]); }}
      onClick={() => fileInputRef.current?.click()}
      className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-4 text-center transition-colors ${
        dragOver ? "border-[var(--brand-viper)] bg-[var(--brand-viper)]/5" : "border-border/80 hover:bg-muted/30"
      }`}
    >
      <input ref={fileInputRef} type="file" accept=".md,.markdown" className="hidden"
        onChange={(e) => { if (e.target.files?.[0]) void handleFile(e.target.files[0]); }} />
      <div className="flex size-8 items-center justify-center rounded-full bg-muted text-muted-foreground"><FileUp className="size-4" /></div>
      <p className="mt-1.5 text-xs font-medium text-foreground">Tarik file <code className="font-mono text-[var(--brand-viper)]">SKILL.md</code> ke sini atau klik untuk browse</p>
    </div>
  );
}

function UploadNotices({ error, success }: { readonly error: string | null; readonly success: string | null }) {
  if (error) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-rose-500/20 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-400">
        <AlertCircle className="size-4 shrink-0" /><span>{error}</span>
      </div>
    );
  }
  if (success) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/10 p-3 text-xs text-emerald-600 dark:text-emerald-400">
        <CheckCircle2 className="size-4 shrink-0" /><span>{success}</span>
      </div>
    );
  }
  return null;
}

interface FieldsProps {
  readonly name: string;
  readonly setName: (val: string) => void;
  readonly tags: string;
  readonly setTags: (val: string) => void;
  readonly description: string;
  readonly setDescription: (val: string) => void;
}

function SkillMetaFields({ name, setName, tags, setTags, description, setDescription }: FieldsProps) {
  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label className="text-xs font-medium text-foreground">Nama Skill <span className="text-rose-500">*</span></label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="misal: audit-keuangan"
            className="w-full rounded-lg border border-border/80 bg-background px-3 py-1.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-foreground">Tags / Label</label>
          <input
            type="text"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder="misal: finance, report, audit"
            className="w-full rounded-lg border border-border/80 bg-background px-3 py-1.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
        </div>
      </div>
      <div className="space-y-1">
        <label className="text-xs font-medium text-foreground">Deskripsi Tugas</label>
        <input
          type="text"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Ringkasan tugas atau kapabilitas yang dimiliki skill ini"
          className="w-full rounded-lg border border-border/80 bg-background px-3 py-1.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        />
      </div>
    </>
  );
}

function VisualSkillForm({ onSubmit, uploading }: {
  readonly onSubmit: (content: string, name: string) => void; readonly uploading: boolean;
}) {
  const [name, setName] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [instructions, setInstructions] = React.useState("");
  const [tags, setTags] = React.useState("");

  const safeName = name.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-");
  const isValid = safeName.length >= 2 && instructions.trim().length >= 10;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValid) return;
    const tagArray = tags.split(",").map((t) => t.trim()).filter(Boolean);
    const md = buildSkillMarkdown({ name: safeName, description, instructions, tags: tagArray });
    onSubmit(md, safeName);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <SkillMetaFields name={name} setName={setName} tags={tags} setTags={setTags} description={description} setDescription={setDescription} />

      <div className="space-y-1">
        <div className="flex items-center justify-between text-xs">
          <label className="font-medium text-foreground">Instruksi Kerja / Prosedur SOP <span className="text-rose-500">*</span></label>
          <span className="text-[11px] text-muted-foreground">Minimal 10 karakter</span>
        </div>
        <textarea
          rows={5}
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          placeholder="Jelaskan langkah-langkah kerja agen saat menjalankan skill ini (misal: 1. Baca data input, 2. Hitung rasio, 3. Tampilkan ringkasan)..."
          className="w-full rounded-lg border border-border/80 bg-background p-3 text-xs leading-relaxed text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        />
      </div>

      <div className="flex items-center justify-between pt-1">
        <p className="text-[11px] text-muted-foreground flex items-center gap-1">
          <Sparkles className="size-3 text-[var(--brand-viper)]" /> Markdown & YAML frontmatter disusun otomatis.
        </p>
        <Button type="submit" disabled={!isValid || uploading} className="gap-1.5 text-xs">
          {uploading ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />} Simpan & Pasang
        </Button>
      </div>
    </form>
  );
}

function RawMarkdownForm({ onSubmit, uploading }: {
  readonly onSubmit: (content: string, name?: string) => void; readonly uploading: boolean;
}) {
  const [content, setContent] = React.useState(TEMPLATE_STARTER);
  const preview = React.useMemo(() => previewSkillMarkdown(content), [content]);

  return (
    <div className="space-y-3">
      <Dropzone onFileLoaded={setContent} />
      <div>
        <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
          <span>Isi Markdown (<code className="font-mono">SKILL.md</code>):</span>
          {preview.valid ? (
            <span className="flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="size-3.5" /> Valid ({preview.name})
            </span>
          ) : (
            <span className="flex items-center gap-1 text-[11px] font-medium text-rose-500">
              <AlertCircle className="size-3.5" /> {preview.error}
            </span>
          )}
        </div>
        <textarea
          value={content}
          onChange={(e) => setContent(e.target.value)}
          rows={7}
          className="w-full rounded-xl border border-border/80 bg-background p-3 font-mono text-xs text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        />
      </div>
      <div className="flex justify-end">
        <Button
          type="button"
          disabled={!preview.valid || uploading}
          onClick={() => onSubmit(content, preview.name)}
          className="gap-1.5 text-xs"
        >
          {uploading ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />} Pasang Skill
        </Button>
      </div>
    </div>
  );
}

export function SkillUploadTab({ onUpload, onImported, uploading, error, success }: SkillUploadTabProps) {
  const [mode, setMode] = React.useState<"form" | "raw" | "url">("form");
  const [importUrl, setImportUrl] = React.useState("");
  const [importing, setImporting] = React.useState(false);
  const [importError, setImportError] = React.useState<string | null>(null);
  const [importSuccess, setImportSuccess] = React.useState<string | null>(null);

  const handleImportUrl = async () => {
    const trimmed = importUrl.trim();
    if (!trimmed) return;
    setImporting(true);
    setImportError(null);
    setImportSuccess(null);
    try {
      const res = await browserSkills().importUrl({ url: trimmed });
      setImportSuccess(`Skill '${res.skill.name}' berhasil diimpor!`);
      setImportUrl("");
      onImported?.();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : "Gagal mengimpor skill");
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between border-b border-border/50 pb-2">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-muted/60 p-0.5">
          <button
            type="button"
            onClick={() => setMode("form")}
            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              mode === "form" ? "bg-background text-foreground shadow-2xs" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <FileText className="size-3" /> Formulir Visual
          </button>
          <button
            type="button"
            onClick={() => setMode("raw")}
            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              mode === "raw" ? "bg-background text-foreground shadow-2xs" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Code2 className="size-3" /> Upload / Raw Markdown
          </button>
          <button
            type="button"
            onClick={() => setMode("url")}
            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              mode === "url" ? "bg-background text-foreground shadow-2xs" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Link2 className="size-3" /> GitHub / URL
          </button>
        </div>
      </div>

      {mode === "form" ? (
        <VisualSkillForm onSubmit={(c, n) => void onUpload(c, n)} uploading={uploading} />
      ) : mode === "raw" ? (
        <RawMarkdownForm onSubmit={(c, n) => void onUpload(c, n)} uploading={uploading} />
      ) : (
        <div className="space-y-2.5 rounded-xl border border-border/70 bg-muted/20 p-3">
          <p className="text-xs font-medium text-foreground">Import SKILL.md dari GitHub / agentskills.io</p>
          <input
            type="url"
            value={importUrl}
            onChange={(e) => setImportUrl(e.target.value)}
            placeholder="https://github.com/org/repo/blob/main/skills/foo/SKILL.md"
            className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs outline-none focus:ring-2 focus:ring-[var(--brand-viper)]/30"
          />
          <Button type="button" size="sm" disabled={importing || !importUrl.trim()} onClick={() => void handleImportUrl()} className="gap-1.5 text-xs">
            {importing ? <Loader2 className="size-3.5 animate-spin" /> : <Link2 className="size-3.5" />}
            Import Skill
          </Button>
          <UploadNotices error={importError} success={importSuccess} />
        </div>
      )}

      <UploadNotices error={error} success={success} />
    </div>
  );
}
