"use client";

import * as React from "react";
import { Code2, CornerDownLeft, MessageSquare, Plus, Search, Settings, Sparkles } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import { projectOf, useProjects } from "@/lib/projects";
import { Modal } from "@/components/ui/modal";
import { cn } from "@/lib/utils";
import { useConversations } from "./use-conversations";

export interface SearchActions {
  readonly onNewChat: () => void;
  readonly onOpenSkills?: () => void;
  readonly onOpenArtifacts?: () => void;
  readonly onOpenSettings: () => void;
}

export interface SearchDialogProps extends SearchActions {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onSelect: (id: string) => void;
}

interface Entry {
  readonly key: string;
  readonly group: "actions" | "chats";
  readonly label: string;
  readonly detail?: string | undefined;
  readonly icon: React.ReactNode;
  readonly run: () => void;
}

const RECENT_LIMIT = 8;
const RESULT_LIMIT = 30;

/** Global search / command palette (Cmd/Ctrl+K and the sidebar "Search"): chats by title plus quick actions. */
export function SearchDialog(props: SearchDialogProps) {
  const { t } = useI18n();
  return (
    <Modal open={props.open} onClose={props.onClose} title={t.history.search} closeLabel={t.nav.close} bare
      className="mt-[-8vh] max-h-[min(560px,calc(100dvh-2rem))] max-w-xl gap-0 overflow-hidden p-0">
      <Body {...props} />
    </Modal>
  );
}

function useEntries(query: string, { onClose, onSelect, onNewChat, onOpenSkills, onOpenArtifacts, onOpenSettings }: SearchDialogProps): Entry[] {
  const { t } = useI18n();
  const { state, driver } = useChat();
  const projects = useProjects();
  const list = useConversations(driver, state.conversationId, state.status, true);
  const done = (fn: () => void) => () => { onClose(); fn(); };
  const needle = query.trim().toLocaleLowerCase();
  const actions: Entry[] = [
    { key: "new", group: "actions" as const, label: t.nav.newChat, icon: <Plus />, run: done(onNewChat) },
    ...(onOpenSkills ? [{ key: "skills", group: "actions" as const, label: t.nav.skills ?? "Skills", icon: <Sparkles />, run: done(onOpenSkills) }] : []),
    ...(onOpenArtifacts ? [{ key: "artifacts", group: "actions" as const, label: t.nav.artifacts, icon: <Code2 />, run: done(onOpenArtifacts) }] : []),
    { key: "settings", group: "actions" as const, label: t.nav.settings, icon: <Settings />, run: done(onOpenSettings) },
  ].filter((entry) => needle === "" || entry.label.toLocaleLowerCase().includes(needle));
  const matches = (list ?? []).filter((item) => needle === "" || item.title.toLocaleLowerCase().includes(needle))
    .toSorted((a, b) => b.updatedAt - a.updatedAt).slice(0, needle === "" ? RECENT_LIMIT : RESULT_LIMIT);
  const chats: Entry[] = matches.map((item) => ({
    key: `c:${item.id}`, group: "chats" as const, label: item.title, detail: projectOf(projects, item.id)?.name,
    icon: <MessageSquare />, run: done(() => onSelect(item.id)),
  }));
  return [...actions, ...chats];
}

function Body(props: SearchDialogProps) {
  const { t } = useI18n();
  const [query, setQuery] = React.useState("");
  const [active, setActive] = React.useState(0);
  const entries = useEntries(query, props);
  const current = Math.min(active, Math.max(0, entries.length - 1));
  const listRef = React.useRef<HTMLUListElement>(null);

  React.useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [current, query]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((value) => (Math.min(value, entries.length - 1) + step + entries.length) % Math.max(1, entries.length));
    } else if (event.key === "Enter") {
      event.preventDefault();
      entries[current]?.run();
    }
  };

  return (
    <div className="flex min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-3 border-b border-border/70 px-4">
        <Search aria-hidden className="size-[18px] shrink-0 text-muted-foreground" />
        <input data-autofocus type="text" role="combobox" aria-expanded aria-controls="global-search-list" aria-label={t.history.search}
          value={query} onChange={(event) => { setQuery(event.target.value); setActive(0); }} onKeyDown={onKeyDown}
          placeholder={t.nav.searchPlaceholder} autoComplete="off" autoCorrect="off" spellCheck={false}
          data-1p-ignore="true" data-lpignore="true" data-form-type="other"
          className="h-14 min-w-0 flex-1 bg-transparent text-[15px] text-foreground outline-none placeholder:text-muted-foreground" />
        <kbd className="hidden shrink-0 rounded-md border border-border/80 px-1.5 py-0.5 font-sans text-[11px] text-muted-foreground sm:block">Esc</kbd>
      </div>
      <Results entries={entries} current={current} query={query} listRef={listRef} onHover={setActive} />
    </div>
  );
}

function Results({ entries, current, query, listRef, onHover }: {
  readonly entries: readonly Entry[]; readonly current: number; readonly query: string;
  readonly listRef: React.RefObject<HTMLUListElement | null>; readonly onHover: (index: number) => void;
}) {
  const { t } = useI18n();
  if (entries.length === 0) {
    return <p className="px-4 py-10 text-center text-[13.5px] text-muted-foreground">{t.nav.searchEmpty}</p>;
  }
  const heading = (entry: Entry, index: number) => {
    if (index > 0 && entries[index - 1]?.group === entry.group) return null;
    const label = entry.group === "actions" ? t.nav.searchActions : query.trim() === "" ? t.nav.searchRecent : t.nav.searchChats;
    return <li role="presentation" className="px-3 pb-1 pt-3 text-[12px] font-medium text-muted-foreground">{label}</li>;
  };
  return (
    <ul ref={listRef} id="global-search-list" role="listbox" className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
      {entries.map((entry, index) => (
        <React.Fragment key={entry.key}>
          {heading(entry, index)}
          <li role="option" aria-selected={index === current} onMouseMove={() => onHover(index)} onClick={entry.run}
            className={cn("flex cursor-pointer items-center gap-3 rounded-[10px] px-3 py-2 text-[14px] text-foreground",
              "[&_svg]:size-[17px] [&_svg]:shrink-0 [&_svg]:text-muted-foreground", index === current && "bg-foreground/[0.07]")}>
            {entry.icon}
            <span className="min-w-0 flex-1 truncate">{entry.label}</span>
            {entry.detail ? <span className="max-w-40 shrink-0 truncate text-[12px] text-muted-foreground">{entry.detail}</span> : null}
            {index === current ? <CornerDownLeft aria-hidden className="!size-3.5" /> : null}
          </li>
        </React.Fragment>
      ))}
    </ul>
  );
}
