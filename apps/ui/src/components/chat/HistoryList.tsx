"use client";

import * as React from "react";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import { togglePinned, usePrefs } from "@/lib/prefs";
import { moveConversation, projectOf, useProjects, type Project } from "@/lib/projects";
import type { ConversationSummary } from "@/lib/chat/types";
import { ConfirmModal } from "@/components/ui/modal";
import { refreshHistory, useConversations } from "./use-conversations";
import { HistoryRow } from "./HistoryRow";
import { NewProjectButton, ProjectFolder, SectionHeader } from "./ProjectFolders";

export interface HistoryListProps {
  readonly onSelect: (id: string) => void;
  /** Called after the active conversation was deleted (the screen goes back to a new chat). */
  readonly onActiveDeleted?: () => void;
  readonly enabled?: boolean;
}

type SectionKey = "pinned" | "projects" | "recents";

/**
 * Claude-style sidebar tree: Pinned (pinned folders + pinned chats), Projects (folders with their chats),
 * Recents (everything else, newest first). Search filters every section; chats can be dragged onto a folder.
 */
export function HistoryList({ onSelect, onActiveDeleted, enabled = true }: HistoryListProps) {
  const { state, driver } = useChat();
  const { t } = useI18n();
  const { pinned } = usePrefs();
  const projects = useProjects();
  const list = useConversations(driver, state.conversationId, state.status, enabled);
  const [deleting, setDeleting] = React.useState<ConversationSummary | null>(null);

  const confirmDelete = async () => {
    if (!deleting) return;
    const wasActive = deleting.id === state.conversationId;
    await driver.deleteConversation(deleting.id);
    if (pinned.includes(deleting.id)) togglePinned(deleting.id);
    moveConversation(deleting.id, null);
    refreshHistory();
    if (wasActive && driver.getState().conversationId === null) onActiveDeleted?.();
  };

  if (list === null) return <HistorySkeleton />;
  const shown = list;
  const renderRow = (item: ConversationSummary) => (
    <HistoryRow key={item.id} item={item} active={item.id === state.conversationId} pinned={pinned.includes(item.id)}
      projects={projects} projectId={projectOf(projects, item.id)?.id ?? null}
      onSelect={() => onSelect(item.id)} onDelete={() => setDeleting(item)}
      onRename={(title) => void driver.renameConversation(item.id, title)} />
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-2">
        <Tree list={list} shown={shown} pinned={pinned} projects={projects} searching={false} renderRow={renderRow} />
      </div>
      <ConfirmModal open={deleting !== null} onClose={() => setDeleting(null)} onConfirm={() => void confirmDelete()}
        title={t.history.deleteTitle} description={t.history.deleteDesc(deleting?.title ?? "")}
        confirmLabel={t.common.delete} cancelLabel={t.common.cancel} />
    </div>
  );
}

interface TreeProps {
  readonly list: readonly ConversationSummary[];
  readonly shown: readonly ConversationSummary[];
  readonly pinned: readonly string[];
  readonly projects: readonly Project[];
  readonly searching: boolean;
  readonly renderRow: (item: ConversationSummary) => React.ReactNode;
}

function Tree({ list, shown, pinned, projects, searching, renderRow }: TreeProps) {
  const { t } = useI18n();
  const [closed, setClosed] = React.useState<ReadonlySet<SectionKey>>(new Set());
  const toggle = (key: SectionKey) => setClosed((prev) => {
    const next = new Set(prev);
    if (!next.delete(key)) next.add(key);
    return next;
  });
  const tree = buildTree(shown, pinned, projects, searching);
  const folder = (project: Project) => (
    <ProjectFolder key={project.id} project={project} items={tree.chatsOf(project)} renderRow={renderRow} forceOpen={searching} />
  );
  const pinnedCount = tree.pinnedProjects.length + tree.pinnedChats.length;
  return (
    <nav aria-label={t.history.title} className="flex flex-col gap-4">
      {list.length === 0 ? <p className="px-3 text-xs text-muted-foreground">{t.history.empty}</p> : null}
      {list.length > 0 && shown.length === 0 && searching ? <p className="px-3 text-xs text-muted-foreground">{t.history.noResults}</p> : null}
      {pinnedCount > 0 ? (
        <Section label={t.history.pinned} open={!closed.has("pinned")} onToggle={() => toggle("pinned")}>
          {tree.pinnedProjects.map(folder)}
          {tree.pinnedChats.map(renderRow)}
        </Section>
      ) : null}
      {tree.otherProjects.length > 0 || !searching ? (
        <Section label={t.history.projects} open={!closed.has("projects")} onToggle={() => toggle("projects")} action={<NewProjectButton />}>
          {tree.otherProjects.map(folder)}
        </Section>
      ) : null}
      {tree.recents.length > 0 ? (
        <Section label={t.history.recents} open={!closed.has("recents")} onToggle={() => toggle("recents")}>
          {tree.recents.map(renderRow)}
        </Section>
      ) : null}
    </nav>
  );
}

function Section({ label, open, onToggle, action, children }: {
  readonly label: string; readonly open: boolean; readonly onToggle: () => void;
  readonly action?: React.ReactNode; readonly children: React.ReactNode;
}) {
  return (
    <section aria-label={label} className="relative">
      <SectionHeader label={label} open={open} onToggle={onToggle} action={action} />
      {open ? <ul className="flex flex-col gap-0.5">{children}</ul> : null}
    </section>
  );
}

/**
 * Splits the (filtered) chats: pinned chats keep pin order; a chat inside a folder shows only in that folder;
 * while searching, folders without a match are hidden. Recents are newest first.
 */
export function buildTree(shown: readonly ConversationSummary[], pinned: readonly string[], projects: readonly Project[], searching: boolean) {
  const byId = new Map(shown.map((item) => [item.id, item]));
  const inFolder = new Set(projects.flatMap((project) => project.conversationIds));
  const chatsOf = (project: Project) => project.conversationIds
    .map((id) => byId.get(id)).filter((item): item is ConversationSummary => item !== undefined);
  const visible = (project: Project) => !searching || chatsOf(project).length > 0;
  const pinnedChats = pinned.map((id) => byId.get(id))
    .filter((item): item is ConversationSummary => item !== undefined && !inFolder.has(item.id));
  const recents = [...shown].filter((item) => !pinned.includes(item.id) && !inFolder.has(item.id))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  return {
    chatsOf,
    pinnedProjects: projects.filter((project) => project.pinned && visible(project)),
    otherProjects: projects.filter((project) => !project.pinned && visible(project)),
    pinnedChats,
    recents,
  };
}

function HistorySkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-2 px-3 py-1">
      {[70, 55, 80, 45].map((width) => <div key={width} className="h-4 animate-pulse rounded bg-muted" style={{ width: `${width}%` }} />)}
    </div>
  );
}
