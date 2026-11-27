"use client";

import * as React from "react";
import { FolderInput, FolderMinus, MoreHorizontal, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { togglePinned } from "@/lib/prefs";
import { moveConversation, type Project } from "@/lib/projects";
import type { ConversationSummary } from "@/lib/chat/types";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/menu";
import { cn } from "@/lib/utils";

/** dataTransfer type for dragging a chat onto a project folder. */
export const DRAG_TYPE = "text/viper-conversation";

// Literal class strings (Tailwind only generates classes it can read in the source).
const FADE_ACTIVE = "[mask-image:linear-gradient(to_right,#000_calc(100%-3rem),transparent_calc(100%-1.25rem))]";
const FADE_IDLE = "[mask-image:linear-gradient(to_right,#000_calc(100%-1.5rem),transparent)] "
  + "group-hover:[mask-image:linear-gradient(to_right,#000_calc(100%-3rem),transparent_calc(100%-1.25rem))] "
  + "group-focus-within:[mask-image:linear-gradient(to_right,#000_calc(100%-3rem),transparent_calc(100%-1.25rem))]";

export interface HistoryRowProps {
  readonly item: ConversationSummary;
  readonly active: boolean;
  readonly pinned: boolean;
  readonly projects: readonly Project[];
  readonly projectId: string | null;
  readonly onSelect: () => void;
  readonly onDelete: () => void;
  readonly onRename: (title: string) => void;
}

export function HistoryRow(props: HistoryRowProps) {
  const { item, active, onSelect, onRename } = props;
  const [editing, setEditing] = React.useState(false);
  if (editing) {
    return <RenameRow title={item.title} onDone={(title) => { setEditing(false); if (title && title !== item.title) onRename(title); }} />;
  }
  return (
    <li draggable onDragStart={(event) => { event.dataTransfer.setData(DRAG_TYPE, item.id); event.dataTransfer.effectAllowed = "move"; }}
      className={cn("group relative flex items-center rounded-[10px] transition-colors",
        active ? "bg-accent/90 text-accent-foreground font-medium shadow-2xs before:absolute before:left-1.5 before:top-2 before:bottom-2 before:w-1 before:rounded-full before:bg-[var(--brand-viper)]" : "text-foreground/85 hover:bg-foreground/[0.06] hover:text-foreground")}>
      <button type="button" onClick={onSelect} aria-current={active ? "page" : undefined}
        className={cn("min-w-0 flex-1 overflow-hidden rounded-[10px] py-[7px] pr-2 text-left text-[14px] outline-none focus-visible:ring-2 focus-visible:ring-ring", active ? "pl-4" : "pl-2.5")}>
        <span className={cn("block whitespace-nowrap", active ? FADE_ACTIVE : FADE_IDLE)}>{item.title}</span>
      </button>
      <RowMenu {...props} onRename={() => setEditing(true)} />
    </li>
  );
}

function RowMenu({ item, active, pinned, projects, projectId, onDelete, onRename }: Omit<HistoryRowProps, "onRename" | "onSelect"> & { readonly onRename: () => void }) {
  const { t } = useI18n();
  return (
    <Menu align="end" wrapperClassName="absolute right-1"
      trigger={({ toggle, open, ref, ...aria }) => (
        <button ref={ref} type="button" onClick={toggle} aria-label={`${t.history.options}: ${item.title}`} {...aria}
          className={cn("flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground hover:shadow-xs",
            "focus-visible:opacity-100 group-hover:opacity-100", open || active ? "opacity-100" : "opacity-0")}>
          <MoreHorizontal className="size-3.5" />
        </button>
      )}>
      <MenuItem icon={<Pencil />} onSelect={onRename}>{t.history.rename}</MenuItem>
      <MenuItem icon={pinned ? <PinOff /> : <Pin />} onSelect={() => togglePinned(item.id)}>{pinned ? t.history.unpin : t.history.pin}</MenuItem>
      {projects.length > 0 ? <MoveTargets id={item.id} projects={projects} projectId={projectId} /> : null}
      <MenuSeparator />
      <MenuItem icon={<Trash2 />} destructive onSelect={onDelete}>{t.history.delete}</MenuItem>
    </Menu>
  );
}

function MoveTargets({ id, projects, projectId }: { readonly id: string; readonly projects: readonly Project[]; readonly projectId: string | null }) {
  const { t } = useI18n();
  return (
    <>
      <MenuSeparator />
      <MenuLabel>{t.history.moveTo}</MenuLabel>
      {projects.map((project) => (
        <MenuItem key={project.id} icon={<FolderInput />} checked={project.id === projectId}
          onSelect={() => moveConversation(id, project.id)}>{project.name}</MenuItem>
      ))}
      {projectId ? <MenuItem icon={<FolderMinus />} onSelect={() => moveConversation(id, null)}>{t.history.removeFromProject}</MenuItem> : null}
    </>
  );
}

/** Inline rename: Enter or leaving the field saves, Escape cancels (and does not close the panel). */
export function RenameRow({ title, onDone, label }: { readonly title: string; readonly onDone: (title: string | null) => void; readonly label?: string }) {
  const { t } = useI18n();
  const [value, setValue] = React.useState(title);
  const done = React.useRef(false);
  const finish = (result: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(result === null ? null : result.trim());
  };
  return (
    <li className="list-none rounded-xl bg-accent px-1.5 py-1">
      <input autoFocus value={value} maxLength={200} aria-label={label ?? t.history.rename}
        onChange={(event) => setValue(event.target.value)}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={() => finish(value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") { event.preventDefault(); finish(value); }
          if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finish(null); }
        }}
        className="h-7.5 w-full rounded-lg border border-ring/60 bg-background px-2 text-xs outline-none" />
    </li>
  );
}
