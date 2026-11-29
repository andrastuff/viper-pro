"use client";

import * as React from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Circle,
  Clock,
  FileCode2,
  GitBranch,
  Layers,
  ListTodo,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { IconButton } from "./Sidebar";

export interface PlanItem {
  id: string;
  project: string;
  task: string;
  goal: string;
  status: "planned" | "working" | "blocked" | "done";
  completed: string[];
  next: string[];
  blockers: string[];
  updatedAt?: string;
}

/** File paths of the changes in /api/git's answer (each change carries its name in `path`); anything else is ignored. */
export function changedPaths(data: unknown): string[] {
  const changes = (data as { changes?: unknown } | null)?.changes;
  if (!Array.isArray(changes)) return [];
  return changes.flatMap((c: { path?: unknown }) => (typeof c?.path === "string" && c.path ? [c.path] : []));
}

/** All steps done -> done; reopening a step of a finished plan -> working again; the first progress on a planned one -> working. */
export function statusAfterToggle(status: PlanItem["status"], remaining: number, completed: number): PlanItem["status"] {
  if (remaining === 0 && completed > 0) return "done";
  return status === "planned" || status === "done" ? "working" : status;
}

export function SidebarPlannerPanel({ enabled }: { readonly enabled: boolean }) {
  const { locale } = useI18n();
  const isEn = locale === "en";
  const { driver } = useChat();

  const [plans, setPlans] = React.useState<PlanItem[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [selectedPlanId, setSelectedPlanId] = React.useState<string | null>(null);
  const [newTodoText, setNewTodoText] = React.useState("");
  const [isCreatingNew, setIsCreatingNew] = React.useState(false);
  const [newTaskSlug, setNewTaskSlug] = React.useState("");
  const [newGoal, setNewGoal] = React.useState("");
  const [filter, setFilter] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<"all" | PlanItem["status"]>("all");
  const [executing, setExecuting] = React.useState(false);
  const [changedFiles, setChangedFiles] = React.useState<readonly string[]>([]);
  const [saveError, setSaveError] = React.useState<string | null>(null);

  const fetchChangedFiles = React.useCallback(async () => {
    try {
      let repoParam = "";
      try {
        const saved = localStorage.getItem("viper:active-repo");
        if (saved) repoParam = `?repo=${encodeURIComponent(saved)}`;
      } catch {}
      const res = await fetch(`/api/git${repoParam}`);
      const data = await res.json();
      setChangedFiles(changedPaths(data));
    } catch {}
  }, []);

  const fetchPlans = React.useCallback(async () => {
    setLoading(true);
    try {
      let repoParam = "";
      try {
        const saved = localStorage.getItem("viper:active-repo");
        if (saved) repoParam = `?repo=${encodeURIComponent(saved)}`;
      } catch {}
      const res = await fetch(`/api/workspace/planner${repoParam}`, { cache: "no-store" });
      const data = await res.json();
      if (data.ok && Array.isArray(data.plans)) {
        setPlans(data.plans);
        // Keep the current selection while it still exists; otherwise fall back to the first plan.
        setSelectedPlanId((current) => (current && data.plans.some((p: PlanItem) => p.id === current) ? current : (data.plans[0]?.id ?? null)));
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (enabled) {
      void fetchPlans();
      void fetchChangedFiles();
    }
    const onRepoChanged = () => {
      void fetchPlans();
      void fetchChangedFiles();
    };
    const onGitUpdated = () => {
      void fetchChangedFiles();
    };
    window.addEventListener("viper:repo-changed", onRepoChanged);
    window.addEventListener("viper:git-updated", onGitUpdated);
    return () => {
      window.removeEventListener("viper:repo-changed", onRepoChanged);
      window.removeEventListener("viper:git-updated", onGitUpdated);
    };
  }, [enabled, fetchPlans, fetchChangedFiles]);

  const selectedPlan = plans.find((p) => p.id === selectedPlanId) || plans[0] || null;

  const persistPlan = async (plan: PlanItem): Promise<boolean> => {
    try {
      const res = await fetch("/api/workspace/planner", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(plan) });
      return res.ok;
    } catch {
      return false;
    }
  };

  /** Shows the change at once, saves it, and puts the previous version back (with a notice) when saving fails. */
  const savePlanUpdate = async (updated: PlanItem) => {
    const previous = plans.find((p) => p.id === updated.id);
    setSaveError(null);
    setPlans((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    if (await persistPlan(updated)) return;
    if (previous) setPlans((prev) => prev.map((p) => (p.id === updated.id ? previous : p)));
    setSaveError(isEn ? "Could not save the plan. Your change was undone." : "Rencana gagal disimpan. Perubahan dibatalkan.");
  };

  const handleToggleTask = (taskText: string, isCurrentlyCompleted: boolean) => {
    if (!selectedPlan) return;
    let nextList = [...selectedPlan.next];
    let completedList = [...selectedPlan.completed];

    if (isCurrentlyCompleted) {
      completedList = completedList.filter((t) => t !== taskText);
      nextList.push(taskText);
    } else {
      nextList = nextList.filter((t) => t !== taskText);
      completedList.push(taskText);
    }

    const updated: PlanItem = {
      ...selectedPlan,
      next: nextList,
      completed: completedList,
      status: statusAfterToggle(selectedPlan.status, nextList.length, completedList.length),
    };
    void savePlanUpdate(updated);
  };

  const handleAddTodo = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlan || !newTodoText.trim()) return;
    const updated: PlanItem = {
      ...selectedPlan,
      next: [...selectedPlan.next, newTodoText.trim()],
    };
    setNewTodoText("");
    void savePlanUpdate(updated);
  };

  const handleDeleteTask = (taskText: string, isCompleted: boolean) => {
    if (!selectedPlan) return;
    const updated: PlanItem = {
      ...selectedPlan,
      next: isCompleted ? selectedPlan.next : selectedPlan.next.filter((t) => t !== taskText),
      completed: isCompleted ? selectedPlan.completed.filter((t) => t !== taskText) : selectedPlan.completed,
    };
    void savePlanUpdate(updated);
  };

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskSlug.trim() || !newGoal.trim()) return;
    const task = newTaskSlug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-");
    const project = plans[0]?.project ?? "viper-pro"; // same project as the plans already listed
    const newPlan: PlanItem = {
      id: `${project}/${task}`, // the id the server reports, so the selection survives a refresh
      project,
      task,
      goal: newGoal.trim(),
      status: "planned",
      completed: [],
      next: ["Analisis kebutuhan & inspeksi kode", "Implementasi perubahan", "Verifikasi dengan test & check"],
      blockers: [],
    };

    setPlans((prev) => [newPlan, ...prev]);
    setSelectedPlanId(newPlan.id);
    setIsCreatingNew(false);
    setNewTaskSlug("");
    setNewGoal("");

    if (!(await persistPlan(newPlan))) {
      setPlans((prev) => prev.filter((p) => p.id !== newPlan.id));
      setSaveError(isEn ? "Could not create the plan." : "Rencana gagal dibuat.");
    }
  };

  const handleRunPlan = async (planToRun?: PlanItem | null) => {
    const target = planToRun ?? selectedPlan;
    if (!target || executing) return;
    setExecuting(true);
    try {
      const remaining = target.next.length > 0 ? target.next.map((s, i) => `${i + 1}. ${s}`).join("\n") : "Lakukan verifikasi menyeluruh";
      const prompt =
        `Jalankan rencana development berikut sekarang secara autonomous:\n\n` +
        `**Task:** ${target.project}/${target.task}\n` +
        `**Goal:** ${target.goal}\n` +
        `**Rencana Langkah:**\n${remaining}\n\n` +
        `Gunakan progress_update untuk memperbarui kemajuan setiap langkah, periksa dengan os_project_check, dan tuntaskan sampai status "done".`;
      await driver.send(prompt);
    } finally {
      setExecuting(false);
    }
  };

  const needle = filter.trim().toLowerCase();
  const filteredPlans = plans.filter((p) => {
    if (statusFilter !== "all" && p.status !== statusFilter) return false;
    if (!needle) return true;
    return (
      p.task.toLowerCase().includes(needle) ||
      p.goal.toLowerCase().includes(needle) ||
      p.next.some((t) => t.toLowerCase().includes(needle))
    );
  });

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-border/60 px-3">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {isEn ? "Dev Planner" : "Rencana Dev"}
          </span>
          <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground">
            {plans.length}
          </span>
        </div>
        <div className="flex items-center gap-0.5">
          <IconButton
            label={isCreatingNew ? (isEn ? "Cancel" : "Batal") : (isEn ? "New Plan" : "Rencana Baru")}
            onClick={() => setIsCreatingNew((v) => !v)}
            className={cn(isCreatingNew && "bg-foreground/[0.08] text-foreground")}
          >
            {isCreatingNew ? <X /> : <Plus />}
          </IconButton>
          <IconButton label={isEn ? "Refresh" : "Segarkan"} onClick={() => void fetchPlans()}>
            <RefreshCw className={cn(loading && "animate-spin")} />
          </IconButton>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="space-y-2 border-b border-border/40 px-2.5 py-2">
        <div className="flex items-center gap-1.5 rounded-lg border border-border/60 bg-background/60 px-2 py-1 focus-within:border-[var(--brand-viper)]/60 focus-within:ring-2 focus-within:ring-[var(--brand-viper)]/15">
          <Search aria-hidden className="size-3 shrink-0 text-muted-foreground" />
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={isEn ? "Filter plans..." : "Filter rencana..."}
            aria-label={isEn ? "Filter plans" : "Filter rencana"}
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
          {(["all", "working", "planned", "done", ...(plans.some((p) => p.status === "blocked") ? ["blocked" as const] : [])] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={cn(
                "rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors",
                statusFilter === key
                  ? "bg-foreground/[0.09] text-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
            >
              {key === "all"
                ? (isEn ? "All" : "Semua")
                : key === "working"
                  ? (isEn ? "Active" : "Aktif")
                  : key === "planned"
                    ? (isEn ? "Planned" : "Terencana")
                    : key === "blocked"
                      ? (isEn ? "Blocked" : "Terblokir")
                      : (isEn ? "Done" : "Selesai")}
            </button>
          ))}
          <span className="ml-auto text-[10.5px] tabular-nums text-muted-foreground">
            {filteredPlans.length}/{plans.length}
          </span>
        </div>
      </div>

      {saveError ? <p role="alert" className="border-b border-destructive/20 bg-destructive/10 px-3 py-1.5 text-[11px] text-destructive">{saveError}</p> : null}

      {/* Main Body */}
      <div className="min-h-0 flex-1 overflow-y-auto p-2.5 space-y-3">
        {/* Create Form */}
        {isCreatingNew ? (
          <form
            onSubmit={handleCreatePlan}
            className="space-y-2.5 rounded-xl border border-border/80 bg-background/80 p-3 shadow-2xs"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--brand-viper)]">
                {isEn ? "Create New Plan" : "Buat Rencana Baru"}
              </span>
              <button
                type="button"
                onClick={() => setIsCreatingNew(false)}
                className="rounded p-0.5 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            </div>
            <input
              type="text"
              placeholder={isEn ? "Task slug (e.g. improve-skills-ui)" : "Slug tugas (contoh: perbaiki-ui-skills)"}
              value={newTaskSlug}
              onChange={(e) => setNewTaskSlug(e.target.value)}
              className="w-full rounded-lg border border-border/70 bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:border-[var(--brand-viper)] focus:ring-1 focus:ring-[var(--brand-viper)]/20"
              required
            />
            <textarea
              rows={2}
              placeholder={isEn ? "Goal / Feature summary..." : "Goal / Ringkasan fitur..."}
              value={newGoal}
              onChange={(e) => setNewGoal(e.target.value)}
              className="w-full resize-none rounded-lg border border-border/70 bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:border-[var(--brand-viper)] focus:ring-1 focus:ring-[var(--brand-viper)]/20"
              required
            />
            <div className="flex items-center justify-end gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => setIsCreatingNew(false)}
                className="rounded-lg px-2.5 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                {isEn ? "Cancel" : "Batal"}
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[var(--brand-viper)] px-3 py-1 text-xs font-semibold text-white shadow-xs hover:brightness-110"
              >
                {isEn ? "Save & Start" : "Simpan Plan"}
              </button>
            </div>
          </form>
        ) : null}

        {/* Selected Plan Details Card */}
        {selectedPlan ? (
          <div className="space-y-3 rounded-xl border border-border/70 bg-background/50 p-3">
            {/* Plan Header */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider",
                    selectedPlan.status === "done" && "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
                    selectedPlan.status === "working" && "bg-[var(--brand-viper)]/10 text-[var(--brand-viper)]",
                    selectedPlan.status === "blocked" && "bg-destructive/10 text-destructive",
                    selectedPlan.status === "planned" && "bg-muted text-muted-foreground",
                  )}
                >
                  <span className="size-1.5 rounded-full bg-current" />
                  {selectedPlan.status}
                </span>
                <span className="truncate text-[11px] font-mono text-muted-foreground">
                  {selectedPlan.task}
                </span>
              </div>

              <p className="text-[12.5px] font-semibold leading-snug text-foreground">
                {selectedPlan.goal}
              </p>

              {/* Progress Bar */}
              {(() => {
                const total = selectedPlan.completed.length + selectedPlan.next.length;
                const percent = total > 0 ? Math.round((selectedPlan.completed.length / total) * 100) : 0;
                return (
                  <div className="space-y-1 pt-0.5">
                    <div className="flex justify-between text-[10.5px] text-muted-foreground">
                      <span>Progress {percent}%</span>
                      <span>
                        {selectedPlan.completed.length}/{total} {isEn ? "tasks" : "tugas"}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full bg-[var(--brand-viper)] transition-all duration-300"
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                  </div>
                );
              })()}

              {/* Run Plan Button */}
              <button
                type="button"
                onClick={() => void handleRunPlan(selectedPlan)}
                disabled={executing}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--brand-viper)] py-1.5 text-xs font-semibold text-white shadow-xs transition hover:brightness-110 active:scale-[0.98] disabled:opacity-50"
              >
                {executing ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Play className="size-3.5 fill-current" />
                )}
                <span>
                  {executing
                    ? (isEn ? "Running Plan in Chat..." : "Sedang Menjalankan di Chat...")
                    : (isEn ? "Run Plan Directly" : "Jalankan Plan Sekarang")}
                </span>
              </button>
            </div>

            {/* Blockers alert if any */}
            {selectedPlan.blockers && selectedPlan.blockers.length > 0 ? (
              <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-2.5 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-destructive text-[11px]">
                  <AlertCircle className="size-3.5" />
                  <span>{isEn ? "Blockers" : "Hambatan"}</span>
                </div>
                <ul className="mt-1 list-inside list-disc space-y-0.5 text-[11px] text-destructive/90">
                  {selectedPlan.blockers.map((b, i) => (
                    <li key={i}>{b}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            {/* Changed Files / Review Section (Antigravity Style) */}
            {changedFiles.length > 0 ? (
              <div className="space-y-2 border-t border-border/40 pt-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {isEn ? "Review Changed Code" : "Review Perubahan Kode"}
                  </span>
                  <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                    {changedFiles.length} {isEn ? "modified" : "diubah"}
                  </span>
                </div>
                <div className="space-y-1">
                  {changedFiles.map((file) => (
                    <button
                      key={file}
                      type="button"
                      onClick={() => {
                        window.dispatchEvent(
                          new CustomEvent("viper:open-diff-review", { detail: { path: file } }),
                        );
                      }}
                      className="group flex w-full items-center justify-between gap-2 rounded-lg border border-border/60 bg-background/60 p-2 text-left text-xs transition hover:border-[var(--brand-viper)]/50 hover:bg-[var(--brand-viper)]/[0.05]"
                      title={isEn ? "Open full diff review drawer" : "Buka drawer review diff lengkap"}
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        <FileCode2 className="size-3.5 shrink-0 text-muted-foreground group-hover:text-[var(--brand-viper)]" />
                        <span className="min-w-0 truncate font-mono text-[11.5px] text-foreground" title={file}>
                          {file.split("/").pop()}
                          {file.includes("/") ? <span className="ml-1.5 text-[10.5px] text-muted-foreground">{file.slice(0, file.lastIndexOf("/"))}</span> : null}
                        </span>
                      </div>
                      <span className="shrink-0 text-[10.5px] font-medium text-[var(--brand-viper)] opacity-0 transition group-hover:opacity-100">
                        {isEn ? "Review ›" : "Periksa ›"}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {/* Tasks Checklist */}
            <div className="space-y-2 border-t border-border/40 pt-2.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                {isEn ? "Tasks Checklist" : "Daftar Tugas"}
              </span>

              {/* Add Todo */}
              <form onSubmit={handleAddTodo} className="flex gap-1.5">
                <input
                  type="text"
                  placeholder={isEn ? "+ Add new task..." : "+ Tambah tugas baru..."}
                  value={newTodoText}
                  onChange={(e) => setNewTodoText(e.target.value)}
                  className="min-w-0 flex-1 rounded-lg border border-border/70 bg-background px-2.5 py-1 text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:border-[var(--brand-viper)]"
                />
                <button
                  type="submit"
                  disabled={!newTodoText.trim()}
                  className="rounded-lg bg-foreground/[0.08] px-2.5 py-1 text-xs font-medium text-foreground hover:bg-foreground/[0.12] disabled:opacity-40"
                >
                  {isEn ? "Add" : "Tambah"}
                </button>
              </form>

              {/* Items */}
              <div className="space-y-1">
                {selectedPlan.next.map((task, idx) => (
                  <div
                    key={`next-${idx}`}
                    className="group flex items-start gap-2 rounded-lg p-1.5 text-xs transition hover:bg-accent/60"
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleTask(task, false)}
                      aria-label={`${isEn ? "Mark done" : "Tandai selesai"}: ${task}`}
                      className="mt-0.5 text-muted-foreground hover:text-[var(--brand-viper)]"
                    >
                      <Circle className="size-3.5" />
                    </button>
                    <span className="flex-1 leading-snug text-foreground">{task}</span>
                    <button
                      type="button"
                      onClick={() => handleDeleteTask(task, false)}
                      aria-label={`${isEn ? "Delete step" : "Hapus langkah"}: ${task}`}
                      className="rounded p-0.5 text-muted-foreground opacity-0 hover:text-destructive group-hover:opacity-100"
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </div>
                ))}

                {selectedPlan.completed.map((task, idx) => (
                  <div
                    key={`done-${idx}`}
                    className="group flex items-start gap-2 rounded-lg p-1.5 text-xs transition hover:bg-accent/60"
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleTask(task, true)}
                      aria-label={`${isEn ? "Reopen" : "Buka lagi"}: ${task}`}
                      className="mt-0.5 text-emerald-500 hover:text-muted-foreground"
                    >
                      <CheckCircle2 className="size-3.5 text-emerald-500" />
                    </button>
                    <span className="flex-1 leading-snug text-muted-foreground line-through">{task}</span>
                    <button
                      type="button"
                      onClick={() => handleDeleteTask(task, true)}
                      aria-label={`${isEn ? "Delete step" : "Hapus langkah"}: ${task}`}
                      className="rounded p-0.5 text-muted-foreground opacity-0 hover:text-destructive group-hover:opacity-100"
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : null}

        {/* Other Plans List */}
        <div className="space-y-1.5 pt-1">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground px-1">
            {isEn ? "All Plans" : "Semua Rencana"} ({filteredPlans.length})
          </span>
          {loading && plans.length === 0 ? (
            <div className="flex items-center gap-2 p-3 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              <span>{isEn ? "Loading plans..." : "Memuat rencana..."}</span>
            </div>
          ) : filteredPlans.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border/70 p-4 text-center text-xs text-muted-foreground">
              {isEn ? "No matching plans." : "Tidak ada rencana yang cocok."}
            </div>
          ) : (
            filteredPlans.map((p) => {
              const isSelected = selectedPlan?.id === p.id;
              const total = p.completed.length + p.next.length;
              return (
                <div
                  key={p.id}
                  onClick={() => setSelectedPlanId(p.id)}
                  className={cn(
                    "group flex cursor-pointer items-start justify-between gap-2 rounded-xl border p-2.5 transition",
                    isSelected
                      ? "border-[var(--brand-viper)]/40 bg-[var(--brand-viper)]/[0.08]"
                      : "border-border/60 bg-background/40 hover:border-border hover:bg-accent/40",
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={cn(
                          "size-1.5 rounded-full shrink-0",
                          p.status === "done" && "bg-emerald-500",
                          p.status === "working" && "bg-[var(--brand-viper)]",
                          p.status === "blocked" && "bg-destructive",
                          p.status === "planned" && "bg-muted-foreground",
                        )}
                      />
                      <span className="truncate text-xs font-semibold text-foreground">
                        {p.goal || p.task}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-[10.5px] text-muted-foreground">
                      <span className="font-mono">{p.task}</span>
                      <span>·</span>
                      <span>
                        {p.completed.length}/{total} {isEn ? "done" : "selesai"}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleRunPlan(p);
                    }}
                    title={isEn ? "Run this plan" : "Jalankan rencana ini"}
                    className="shrink-0 rounded-lg border border-border/70 bg-background px-2 py-1 text-[11px] font-medium text-foreground transition hover:border-[var(--brand-viper)]/50 hover:bg-[var(--brand-viper)]/10"
                  >
                    <Play className="size-2.5 fill-current" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
