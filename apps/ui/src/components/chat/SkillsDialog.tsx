"use client";

import * as React from "react";
import { Plus } from "lucide-react";
import { PanelDialog, Segmented } from "@/components/ui/panel-dialog";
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

type SkillsTab = "installed" | "upload";

function SkillsTabs({ count, tab, onTabChange }: {
  readonly count: number; readonly tab: SkillsTab; readonly onTabChange: (t: SkillsTab) => void;
}) {
  return (
    <Segmented value={tab} onChange={onTabChange} options={[
      { id: "installed", label: <>Terpasang <span className="tabular-nums text-muted-foreground">{count}</span></> },
      { id: "upload", label: <><Plus className="size-3.5" /> Tambah Skill</> },
    ]} />
  );
}

function useSkillsManager(open: boolean) {
  const [skills, setSkills] = React.useState<SkillSummary[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [reloadKey, setReloadKey] = React.useState(0);

  React.useEffect(() => {
    if (!open) return;
    let active = true;
    browserSkills().list()
      .then((res) => { if (active && res.ok) setSkills(res.skills); })
      .catch(() => undefined)
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [open, reloadKey]);

  return {
    skills,
    loading,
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

  const { skills, loading, reload } = useSkillsManager(open);
  const { uploading, uploadError, uploadSuccess, handleUpload, handleDelete } = useSkillActions(reload, setTab);

  return (
    <>
      <PanelDialog open={open} onClose={onClose} title="Katalog Skill" subtitle="Kemampuan tambahan yang bisa dipakai Viper."
        controls={<SkillsTabs count={skills.length} tab={tab} onTabChange={setTab} />}>
        <div className="flex flex-col gap-4">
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
            <SkillUploadTab onUpload={handleUpload} uploading={uploading} error={uploadError} success={uploadSuccess} />
          )}
        </div>
      </PanelDialog>
      <SkillDetailModal skill={selectedSkill} onClose={() => setSelectedSkill(null)} onRun={(name) => { onRunSkill(`Gunakan skill ${name} untuk: `); onClose(); }} />
      <ClaudeCodeModal open={claudeOpen} onClose={() => setClaudeOpen(false)} />
    </>
  );
}
