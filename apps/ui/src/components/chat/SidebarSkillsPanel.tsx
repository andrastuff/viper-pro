"use client";

import * as React from "react";
import { Loader2, Play, Plus, RefreshCw, Search, Trash2, X } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { browserSkills } from "@/lib/skills/service";
import type { SkillDetail, SkillSummary } from "@/lib/skills/types";
import { cn } from "@/lib/utils";
import { IconButton } from "./Sidebar";
import { SkillDetailModal } from "./skills/SkillDetailModal";
import { SkillUploadTab } from "./skills/SkillUploadTab";

export function SidebarSkillsPanel({
  enabled,
  onRunSkill,
}: {
  readonly enabled: boolean;
  readonly onRunSkill?: (prompt: string) => void;
}) {
  const { locale } = useI18n();
  const isEn = locale === "en";
  const [skills, setSkills] = React.useState<SkillSummary[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [tab, setTab] = React.useState<"installed" | "upload">("installed");
  const [filter, setFilter] = React.useState("");
  const [sourceFilter, setSourceFilter] = React.useState<"all" | "custom" | "draft" | "builtin">("all");
  const [selectedSkill, setSelectedSkill] = React.useState<SkillDetail | null>(null);
  const [uploading, setUploading] = React.useState(false);
  const [uploadError, setUploadError] = React.useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!enabled) return;
    let active = true;
    setLoading(true);
    browserSkills()
      .list()
      .then((res) => {
        if (active && res.ok) setSkills(res.skills);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [enabled, reloadKey]);

  const reload = () => {
    setLoading(true);
    void browserSkills().reload().catch(() => {});
    setReloadKey((k) => k + 1);
  };

  const handleUpload = async (content: string, name?: string) => {
    setUploading(true);
    setUploadError(null);
    setUploadSuccess(null);
    try {
      const res = await browserSkills().upload({ content, name });
      if (res.ok) {
        setUploadSuccess(
          isEn
            ? `Skill '${name ?? res.skill.name}' installed!`
            : `Skill '${name ?? res.skill.name}' berhasil dipasang!`,
        );
        reload();
        setTimeout(() => setTab("installed"), 1000);
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : (isEn ? "Failed to install skill" : "Gagal memasang skill"));
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (skill: SkillSummary) => {
    if (!window.confirm(isEn ? `Delete skill '${skill.name}'?` : `Hapus skill '${skill.name}'?`)) return;
    try {
      await browserSkills().delete(skill.name);
      reload();
    } catch (err) {
      alert(err instanceof Error ? err.message : (isEn ? "Failed to delete skill" : "Gagal menghapus skill"));
    }
  };

  const handleSelect = async (skill: SkillSummary) => {
    try {
      const res = await browserSkills().get(skill.name);
      if (res.ok) setSelectedSkill(res.skill);
    } catch {
      // ignore
    }
  };

  const needle = filter.trim().toLowerCase();
  const filtered = skills.filter((s) => {
    const isDraft = Boolean(s.isDraft || s.name.startsWith("auto-"));
    if (sourceFilter === "custom" && s.isBuiltin) return false;
    if (sourceFilter === "draft" && !isDraft) return false;
    if (sourceFilter === "builtin" && !s.isBuiltin) return false;
    if (!needle) return true;
    return (
      s.name.toLowerCase().includes(needle) ||
      (s.description ?? "").toLowerCase().includes(needle)
    );
  });

  return (
    <>
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-border/60 px-3">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Skills
          </span>
          <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground">
            {skills.length}
          </span>
        </div>
        <div className="flex items-center gap-0.5">
          <IconButton
            label={tab === "upload" ? (isEn ? "Installed Skills" : "Skill Terpasang") : (isEn ? "Add Skill" : "Tambah Skill")}
            onClick={() => setTab((t) => (t === "installed" ? "upload" : "installed"))}
            className={cn(tab === "upload" && "bg-foreground/[0.08] text-foreground")}
          >
            <Plus />
          </IconButton>
          <IconButton label={isEn ? "Refresh" : "Segarkan"} onClick={reload}>
            <RefreshCw className={cn(loading && "animate-spin")} />
          </IconButton>
        </div>
      </div>

      {tab === "installed" ? (
        <>
          <div className="space-y-2 border-b border-border/40 px-2.5 py-2">
            <div className="flex items-center gap-1.5 rounded-lg border border-border/60 bg-background/60 px-2 py-1 focus-within:border-[var(--brand-viper)]/60 focus-within:ring-2 focus-within:ring-[var(--brand-viper)]/15">
              <Search aria-hidden className="size-3 shrink-0 text-muted-foreground" />
              <input
                type="text"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder={isEn ? "Filter skills..." : "Filter skill..."}
                aria-label={isEn ? "Filter skills" : "Filter skill"}
                spellCheck={false}
                className="min-w-0 flex-1 bg-transparent text-[12px] text-foreground placeholder:text-muted-foreground/70 focus:outline-none"
              />
              {filter ? (
                <button
                  type="button"
                  onClick={() => setFilter("")}
                  aria-label={isEn ? "Clear filter" : "Hapus filter"}
                  className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              ) : null}
            </div>
            <div className="flex items-center gap-1">
              {(["all", "custom", "draft", "builtin"] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSourceFilter(key)}
                  className={cn(
                    "rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors",
                    sourceFilter === key
                      ? "bg-foreground/[0.09] text-foreground"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  {key === "all"
                    ? (isEn ? "All" : "Semua")
                    : key === "custom"
                      ? (isEn ? "Custom" : "Kustom")
                      : key === "draft"
                        ? (isEn ? "Learned" : "Draft")
                        : (isEn ? "Built-in" : "Bawaan")}
                </button>
              ))}
              <span className="ml-auto text-[10.5px] tabular-nums text-muted-foreground">
                {filtered.length}/{skills.length}
              </span>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {loading && skills.length === 0 ? (
              <div className="flex items-center gap-2 px-2 py-4 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" />
                <span>{isEn ? "Loading skills..." : "Memuat skill..."}</span>
              </div>
            ) : filtered.length === 0 ? (
              <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                {isEn ? "No matching skills." : "Tidak ada skill yang cocok."}
              </p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {filtered.map((skill) => (
                  <li
                    key={skill.name}
                    className="group rounded-xl border border-border/60 bg-background/50 p-2.5 transition-colors hover:border-border hover:bg-accent/40"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => void handleSelect(skill)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <span className="block truncate text-[12.5px] font-semibold text-foreground group-hover:text-[var(--brand-viper)]">
                          {skill.name}
                        </span>
                      </button>
                      <div className="flex shrink-0 items-center gap-1">
                        {!skill.isBuiltin ? (
                          <button
                            type="button"
                            onClick={() => void handleDelete(skill)}
                            title={isEn ? "Delete skill" : "Hapus skill"}
                            aria-label={isEn ? `Delete ${skill.name}` : `Hapus ${skill.name}`}
                            className="rounded-md p-1 text-muted-foreground opacity-0 transition hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100"
                          >
                            <Trash2 className="size-3" />
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => onRunSkill?.(`/${skill.name} `)}
                          title={isEn ? "Use skill" : "Gunakan skill"}
                          className="inline-flex items-center gap-1 rounded-lg border border-border/70 bg-background px-2 py-0.5 text-[11px] font-medium text-foreground transition hover:border-[var(--brand-viper)]/50 hover:bg-[var(--brand-viper)]/10"
                        >
                          <Play className="size-2.5 fill-current" />
                          <span>{isEn ? "Use" : "Pakai"}</span>
                        </button>
                      </div>
                    </div>
                    {skill.description ? (
                      <button
                        type="button"
                        onClick={() => void handleSelect(skill)}
                        className="mt-1 block w-full text-left"
                      >
                        <p className="line-clamp-2 text-[11.5px] leading-relaxed text-muted-foreground">
                          {skill.description}
                        </p>
                      </button>
                    ) : null}
                    <div className="mt-1.5 flex items-center gap-1.5 text-[10px] text-muted-foreground/80">
                      <span
                        className={cn(
                          "rounded px-1.5 py-0.5 font-medium",
                          !skill.isBuiltin
                            ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                            : "bg-muted text-muted-foreground",
                        )}
                      >
                        {!skill.isBuiltin ? (isEn ? "Custom" : "Kustom") : (isEn ? "Built-in" : "Bawaan")}
                      </span>
                      {(skill.isDraft || skill.name.startsWith("auto-")) ? (
                        <span className="rounded bg-amber-500/10 px-1.5 py-0.5 font-medium text-amber-700 dark:text-amber-300">
                          {isEn ? "Auto Draft" : "Draft Otomatis"}
                        </span>
                      ) : null}
                      {skill.scriptCount > 0 ? (
                        <span className="rounded bg-muted px-1.5 py-0.5 font-medium">Script</span>
                      ) : (
                        <span className="rounded bg-muted px-1.5 py-0.5 font-medium">SOP</span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
          <SkillUploadTab
            uploading={uploading}
            error={uploadError}
            success={uploadSuccess}
            onUpload={handleUpload}
            onImported={reload}
          />
        </div>
      )}

      {selectedSkill ? (
        <SkillDetailModal
          skill={selectedSkill}
          onClose={() => setSelectedSkill(null)}
          onRun={(prompt) => {
            setSelectedSkill(null);
            onRunSkill?.(prompt);
          }}
          onChanged={reload}
        />
      ) : null}
    </>
  );
}
