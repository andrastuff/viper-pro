"use client";

import * as React from "react";
import { Blocks, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { browserSkills } from "@/lib/skills/service";
import type { SkillDetail, SkillSummary } from "@/lib/skills/types";
import { InstalledSkillsTab } from "./skills/InstalledSkillsTab";
import { SkillUploadTab } from "./skills/SkillUploadTab";
import { SkillDetailModal } from "./skills/SkillDetailModal";
import { ClaudeCodeModal } from "@/components/plugins/ClaudeCodePlugin";

interface SkillsDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onRunSkill: (prompt: string) => void;
}

function SkillsHeader({
  count,
  tab,
  onTabChange,
  onClose,
}: {
  readonly count: number;
  readonly tab: "installed" | "upload";
  readonly onTabChange: (t: "installed" | "upload") => void;
  readonly onClose: () => void;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-border/60 pb-3">
      <div>
        <h2 className="flex items-center gap-2 text-base font-bold tracking-tight text-foreground">
          <Blocks className="size-4 text-amber-600 dark:text-amber-400" /> Katalog Skill
        </h2>
        <p className="text-xs text-muted-foreground">Ekstensi kapabilitas mandiri untuk agen otonom Viper Pro.</p>
      </div>
      <div className="flex items-center gap-2">
        <div className="flex items-center gap-1.5 rounded-lg border border-border/70 bg-muted/40 p-1">
          <button
            type="button"
            onClick={() => onTabChange("installed")}
            className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
              tab === "installed" ? "bg-background text-foreground shadow-2xs" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Terpasang ({count})
          </button>
          <button
            type="button"
            onClick={() => onTabChange("upload")}
            className={`flex items-center gap-1 rounded-md px-3 py-1 text-xs font-medium transition-colors ${
              tab === "upload" ? "bg-background text-foreground shadow-2xs" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Plus className="size-3" /> Tambah Skill
          </button>
        </div>
        <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label="Tutup" className="size-8">
          <X className="size-4" />
        </Button>
      </div>
    </div>
  );
}

function useSkillsManager(open: boolean) {
  const [skills, setSkills] = React.useState<SkillSummary[]>([]);
  const [diagnostics, setDiagnostics] = React.useState<string[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [reloadKey, setReloadKey] = React.useState(0);

  React.useEffect(() => {
    if (!open) return;
    let active = true;
    browserSkills().list()
      .then((res) => {
        if (!active || !res.ok) return;
        setSkills(res.skills); setDiagnostics(res.diagnostics ?? []);
      })
      .catch(() => undefined)
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [open, reloadKey]);

  return {
    skills,
    diagnostics,
    loading,
    refreshList: () => setReloadKey((k) => k + 1),
    reload: () => {
      setLoading(true);
      void browserSkills().reload().catch(() => {});
      setReloadKey((k) => k + 1);
    },
  };
}

function useSkillActions(reload: () => void, setTab: (t: "installed" | "upload") => void) {
  const [uploading, setUploading] = React.useState(false);
  const [uploadError, setUploadError] = React.useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = React.useState<string | null>(null);

  const handleUpload = async (content: string, name?: string) => {
    setUploading(true); setUploadError(null); setUploadSuccess(null);
    try {
      const res = await browserSkills().upload({ content, name });
      if (res.ok) {
        setUploadSuccess(`Skill '${name ?? res.skill.name}' berhasil dipasang!`);
        reload();
        setTimeout(() => setTab("installed"), 1000);
      }
    } catch (err) { setUploadError(err instanceof Error ? err.message : "Gagal memasang skill"); }
    finally { setUploading(false); }
  };

  const handleDelete = async (skill: SkillSummary) => {
    if (!window.confirm(`Hapus skill '${skill.name}'?`)) return;
    try { await browserSkills().delete(skill.name); reload(); }
    catch (err) { alert(err instanceof Error ? err.message : "Gagal menghapus skill"); }
  };

  return { uploading, uploadError, uploadSuccess, handleUpload, handleDelete };
}

export function SkillsDialog({ open, onClose, onRunSkill }: SkillsDialogProps) {
  const [tab, setTab] = React.useState<"installed" | "upload">("installed");
  const [selectedSkill, setSelectedSkill] = React.useState<SkillDetail | null>(null);
  const [claudeOpen, setClaudeOpen] = React.useState(false);

  const { skills, diagnostics, loading, reload, refreshList } = useSkillsManager(open);
  const { uploading, uploadError, uploadSuccess, handleUpload, handleDelete } = useSkillActions(reload, setTab);

  return (
    <>
      <Modal open={open} onClose={onClose} title="Katalog Skill" closeLabel="Tutup" bare className="max-w-3xl p-5">
        <div className="flex flex-col gap-4">
          <SkillsHeader count={skills.length} tab={tab} onTabChange={setTab} onClose={onClose} />
          {tab === "installed" && diagnostics.length > 0 && <details className="rounded-md border border-border p-2 text-xs">
            <summary>{diagnostics.length} skill tidak dapat dimuat</summary>
            <ul className="list-disc pl-5">{diagnostics.map(message => <li key={message}>{message}</li>)}</ul>
          </details>}
          {tab === "installed" ? (
            <InstalledSkillsTab
              skills={skills}
              loading={loading}
              onRefresh={reload}
              onSelect={(s) => void browserSkills().get(s.name).then((res) => res.ok && setSelectedSkill(res.skill))}
              onRun={(s) => { onRunSkill(`Gunakan skill ${s.name} untuk: `); onClose(); }}
              onDelete={(s) => void handleDelete(s)}
              onOpenClaudeCode={() => setClaudeOpen(true)}
            />
          ) : (
            <SkillUploadTab onUpload={handleUpload} onImported={() => { refreshList(); setTab("installed"); }}
              uploading={uploading} error={uploadError} success={uploadSuccess} />
          )}
        </div>
      </Modal>
      <SkillDetailModal skill={selectedSkill} onClose={() => setSelectedSkill(null)} onRun={(name) => { onRunSkill(`Gunakan skill ${name} untuk: `); onClose(); }} />
      <ClaudeCodeModal open={claudeOpen} onClose={() => setClaudeOpen(false)} />
    </>
  );
}
