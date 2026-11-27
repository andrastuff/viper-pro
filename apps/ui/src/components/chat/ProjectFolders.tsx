"use client";

import * as React from "react";
import { ChevronRight, FolderClosed, FolderOpen, FolderPlus, MoreHorizontal, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { createProject, deleteProject, moveConversation, renameProject, setOpenProject, useOpenProjectId, toggleProjectCollapsed, toggleProjectPinned, type Project } from "@/lib/projects";
import type { ConversationSummary } from "@/lib/chat/types";
import { ConfirmModal } from "@/components/ui/modal";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { cn } from "@/lib/utils";
import { DRAG_TYPE, RenameRow } from "./HistoryRow";

export interface ProjectFolderProps {
  readonly project: Project;
  readonly items: readonly ConversationSummary[];
  /** Renders one chat row (keeps the row menu/rename logic in HistoryList). */
  readonly renderRow: (item: ConversationSummary) => React.ReactNode;
  readonly forceOpen: boolean;
}

/** A Claude-style project folder: header with chevron, indented chats with a guide line, drop target for chats. */
export function ProjectFolder({ project, items, renderRow, forceOpen }: ProjectFolderProps) {
  const { t } = useI18n();
  const [renaming, setRenaming] = React.useState(false);
  const [confirming, setConfirming] = React.useState(false);
  const [dropping, setDropping] = React.useState(false);
  const open = forceOpen || !project.collapsed;
  const active = useOpenProjectId() === project.id;
  const openPage = () => setOpenProject(project.id);
  const onDrop = (event: React.DragEvent) => {
    const id = event.dataTransfer.getData(DRAG_TYPE);
    setDropping(false);
    if (id) { event.preventDefault(); moveConversation(id, project.id); }
  };
  if (renaming) {
    return <RenameRow title={project.name} label={t.history.projectName}
      onDone={(name) => { setRenaming(false); if (name) renameProject(project.id, name); }} />;
  }
  return (
    <li className="list-none" onDragOver={(event) => { if (event.dataTransfer.types.includes(DRAG_TYPE)) { event.preventDefault(); setDropping(true); } }}
      onDragLeave={() => setDropping(false)} onDrop={onDrop}>
      <div className={cn("group relative flex items-center rounded-[10px] transition-colors hover:bg-foreground/[0.06]",
        active && "bg-foreground/[0.08]", dropping && "bg-[var(--brand-viper)]/10 ring-1 ring-[var(--brand-viper)]/40")}>
        <button type="button" onClick={() => toggleProjectCollapsed(project.id)} aria-expanded={open}
          aria-label={`${open ? t.history.collapse : t.history.expand}: ${project.name}`}
          className="ml-1 flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-foreground/[0.08] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
        </button>
        <button type="button" onClick={openPage} aria-current={active ? "page" : undefined}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-[10px] py-[7px] pl-1 pr-9 text-left text-[14px] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {open ? <FolderOpen className="size-[18px] shrink-0 stroke-[1.75] text-muted-foreground" /> : <FolderClosed className="size-[18px] shrink-0 stroke-[1.75] text-muted-foreground" />}
          <span className={cn("truncate", active && "font-medium")}>{project.name}</span>
          {items.length > 0 ? <span className="ml-auto text-[12px] tabular-nums text-muted-foreground transition-opacity group-focus-within:opacity-0 group-hover:opacity-0">{items.length}</span> : null}
        </button>
        <FolderMenu project={project} onRename={() => setRenaming(true)} onDelete={() => setConfirming(true)} />
      </div>
      {open ? (
        <ul className="ml-[19px] mt-0.5 flex flex-col gap-px border-l border-border/70 pl-2">
          {items.length === 0 ? <li className="px-3 py-1.5 text-[12.5px] text-muted-foreground/80">{t.history.emptyProject}</li> : items.map(renderRow)}
        </ul>
      ) : null}
      <ConfirmModal open={confirming} onClose={() => setConfirming(false)} onConfirm={() => deleteProject(project.id)}
        title={t.history.deleteProjectTitle} description={t.history.deleteProjectDesc(project.name)}
        confirmLabel={t.common.delete} cancelLabel={t.common.cancel} />
    </li>
  );
}

function FolderMenu({ project, onRename, onDelete }: { readonly project: Project; readonly onRename: () => void; readonly onDelete: () => void }) {
  const { t } = useI18n();
  return (
    <Menu align="end" wrapperClassName="absolute right-1"
      trigger={({ toggle, open, ref, ...aria }) => (
        <button ref={ref} type="button" onClick={toggle} aria-label={`${t.history.projectOptions}: ${project.name}`} {...aria}
          className={cn("flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground",
            "focus-visible:opacity-100 group-hover:opacity-100", open ? "opacity-100" : "opacity-0")}>
          <MoreHorizontal className="size-3.5" />
        </button>
      )}>
      <MenuItem icon={<Pencil />} onSelect={onRename}>{t.history.rename}</MenuItem>
      <MenuItem icon={project.pinned ? <PinOff /> : <Pin />} onSelect={() => toggleProjectPinned(project.id)}>
        {project.pinned ? t.history.unpin : t.history.pin}
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon={<Trash2 />} destructive onSelect={onDelete}>{t.history.delete}</MenuItem>
    </Menu>
  );
}

/** Section header with a collapse chevron (Claude: "Pinned ⌄", "Recents ⌄") and an optional action button. */
export function SectionHeader({ label, open, onToggle, action }: {
  readonly label: string; readonly open: boolean; readonly onToggle: () => void; readonly action?: React.ReactNode;
}) {
  return (
    <div className="group/section flex min-h-7 items-center justify-between px-2.5 pb-0.5">
      <button type="button" onClick={onToggle} aria-expanded={open}
        className="flex items-center gap-1 rounded-md text-[12.5px] font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <span>{label}</span>
        <ChevronRight className={cn("size-3 transition-transform", open && "rotate-90")} />
      </button>
      {action}
    </div>
  );
}

/** "+" next to the Projects header: creates a folder and lets the user name it right away. */
export function NewProjectButton() {
  const { t } = useI18n();
  const [naming, setNaming] = React.useState(false);
  if (naming) {
    return (
      <div className="absolute inset-x-1 z-10">
        <RenameRow title="" label={t.history.projectName} onDone={(name) => { setNaming(false); if (name) createProject(name); }} />
      </div>
    );
  }
  return (
    <button type="button" onClick={() => setNaming(true)} aria-label={t.history.newProject} title={t.history.newProject}
      className="flex size-6 items-center justify-center rounded-md text-muted-foreground opacity-70 outline-none hover:bg-accent hover:text-foreground hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring">
      <FolderPlus className="size-3.5" />
    </button>
  );
}
