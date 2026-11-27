"use client";

import * as React from "react";
import { Folder, FolderPlus, MessageSquare, Pin, Plus, Search } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import { createProject, setOpenProject, useProjects, type Project } from "@/lib/projects";
import type { ConversationSummary } from "@/lib/chat/types";
import { cn } from "@/lib/utils";
import { useConversations } from "./use-conversations";

type Sort = "recent" | "name";

/** "2 jam lalu" / "kemarin": the project's last activity in the user's language. */
function ago(timestamp: number, locale: string): string {
  const seconds = Math.round((timestamp - Date.now()) / 1000);
  const units: readonly [Intl.RelativeTimeFormatUnit, number][] = [["day", 86_400], ["hour", 3_600], ["minute", 60]];
  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size) return formatter.format(Math.round(seconds / size), unit);
  }
  return formatter.format(0, "second");
}

interface Row {
  readonly project: Project;
  readonly chats: readonly ConversationSummary[];
  readonly last: number;
}

/** Page behind the sidebar "Projects" item: toolbar (search, sort, new) and one rich card per project. */
export function ProjectsHome() {
  const { t, locale } = useI18n();
  const { state, driver } = useChat();
  const projects = useProjects();
  const list = useConversations(driver, state.conversationId, state.status, true);
  const [query, setQuery] = React.useState("");
  const [sort, setSort] = React.useState<Sort>("recent");
  const [naming, setNaming] = React.useState(false);
  const [name, setName] = React.useState("");

  const rows = React.useMemo<readonly Row[]>(() => {
    const byId = new Map((list ?? []).map((item) => [item.id, item]));
    const needle = query.trim().toLowerCase();
    const built = projects
      .filter((project) => !needle || project.name.toLowerCase().includes(needle))
      .map((project) => {
        const chats = project.conversationIds.map((id) => byId.get(id)).filter((item): item is ConversationSummary => item !== undefined)
          .sort((a, b) => b.updatedAt - a.updatedAt);
        return { project, chats, last: chats[0]?.updatedAt ?? 0 };
      });
    const order = (a: Row, b: Row) => sort === "name" ? a.project.name.localeCompare(b.project.name) : b.last - a.last;
    return built.sort((a, b) => Number(b.project.pinned) - Number(a.project.pinned) || order(a, b));
  }, [projects, list, query, sort]);

  const create = () => {
    const value = name.trim();
    if (!value) return;
    const id = createProject(value);
    setName("");
    setNaming(false);
    setOpenProject(id);
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 pb-12 pt-10">
        <header className="flex items-end justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-[28px] font-semibold leading-tight tracking-tight text-foreground">{t.nav.projects}</h1>
            <p className="mt-1.5 text-[14px] text-muted-foreground">{t.history.projectsHomeSub}</p>
          </div>
          <NewProjectButton onClick={() => setNaming(true)} label={t.history.newProject} />
        </header>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <label className="relative block flex-1">
            <Search aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t.history.projectsSearch}
              aria-label={t.history.projectsSearch}
              className="h-10 w-full rounded-xl border border-border/80 bg-card/80 pl-10 pr-3 text-[14px] text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-[var(--brand-viper)]/50 focus-visible:ring-2 focus-visible:ring-[var(--brand-viper)]/15" />
          </label>
          <SortSwitch value={sort} onChange={setSort} recent={t.history.sortRecent} byName={t.history.sortName} />
        </div>

        {projects.length === 0 && !naming ? (
          <Empty text={t.history.projectsHomeEmpty} action={t.history.newProject} onAction={() => setNaming(true)} />
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {naming ? (
              <li>
                <form onSubmit={(event) => { event.preventDefault(); create(); }}
                  className="flex h-full min-h-[150px] flex-col justify-between gap-4 rounded-2xl border border-[var(--brand-viper)]/40 bg-card p-4 ring-4 ring-[var(--brand-viper)]/10">
                  <input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder={t.history.projectName}
                    aria-label={t.history.projectName} onKeyDown={(event) => { if (event.key === "Escape") { setNaming(false); setName(""); } }}
                    className="w-full bg-transparent text-[16px] font-medium text-foreground outline-none placeholder:text-muted-foreground" />
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => { setNaming(false); setName(""); }}
                      className="rounded-lg px-3 py-1.5 text-[13px] text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                      {t.common.cancel}
                    </button>
                    <button type="submit" disabled={!name.trim()}
                      className="rounded-lg bg-foreground px-3 py-1.5 text-[13px] font-medium text-background outline-none disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-ring">
                      {t.history.newProject}
                    </button>
                  </div>
                </form>
              </li>
            ) : null}
            {rows.map((row) => <ProjectCard key={row.project.id} row={row} locale={locale} />)}
            {!naming && rows.length > 0 && !query ? (
              <li>
                <button type="button" onClick={() => setNaming(true)}
                  className="flex h-full min-h-[150px] w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border bg-transparent text-muted-foreground outline-none transition-colors hover:border-[var(--brand-viper)]/50 hover:bg-card/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                  <span aria-hidden className="flex size-9 items-center justify-center rounded-full bg-muted"><Plus className="size-4" /></span>
                  <span className="text-[13.5px] font-medium">{t.history.newProject}</span>
                </button>
              </li>
            ) : null}
          </ul>
        )}
        {projects.length > 0 && rows.length === 0 ? <Empty text={t.history.projectsNoMatch} /> : null}
      </div>
    </div>
  );
}

function NewProjectButton({ onClick, label }: { readonly onClick: () => void; readonly label: string }) {
  return (
    <button type="button" onClick={onClick}
      className="flex shrink-0 items-center gap-2 rounded-xl bg-foreground px-4 py-2.5 text-[13.5px] font-medium text-background shadow-xs outline-none transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring">
      <FolderPlus className="size-4" /> {label}
    </button>
  );
}

function SortSwitch({ value, onChange, recent, byName }: {
  readonly value: Sort; readonly onChange: (sort: Sort) => void; readonly recent: string; readonly byName: string;
}) {
  const items: readonly { id: Sort; label: string }[] = [{ id: "recent", label: recent }, { id: "name", label: byName }];
  return (
    <div role="group" className="flex shrink-0 rounded-xl border border-border/80 bg-card/80 p-0.5">
      {items.map((item) => (
        <button key={item.id} type="button" aria-pressed={value === item.id} onClick={() => onChange(item.id)}
          className={cn("rounded-[10px] px-3 py-1.5 text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
            value === item.id ? "bg-foreground/[0.08] font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}>
          {item.label}
        </button>
      ))}
    </div>
  );
}

function ProjectCard({ row, locale }: { readonly row: Row; readonly locale: string }) {
  const { t } = useI18n();
  const { project, chats, last } = row;
  const preview = chats.slice(0, 2);
  return (
    <li>
      <button type="button" onClick={() => setOpenProject(project.id)}
        className="group flex h-full min-h-[150px] w-full flex-col gap-4 rounded-2xl border border-border/80 bg-card p-4 text-left shadow-xs outline-none transition-all hover:-translate-y-0.5 hover:border-[var(--brand-viper)]/40 hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring">
        <span className="flex items-center gap-3">
          <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[var(--brand-viper)]/12 text-[var(--brand-viper)] transition-colors group-hover:bg-[var(--brand-viper)] group-hover:text-white">
            <Folder className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-semibold text-foreground">{project.name}</span>
            <span className="block text-[12.5px] text-muted-foreground">
              {t.history.chatsCount(project.conversationIds.length)}{last > 0 ? ` · ${ago(last, locale)}` : ""}
            </span>
          </span>
          {project.pinned ? <Pin aria-label={t.history.pinned} className="size-3.5 shrink-0 rotate-45 text-muted-foreground" /> : null}
        </span>
        {preview.length > 0 ? (
          <span className="flex flex-col gap-1.5 border-t border-border/60 pt-3">
            {preview.map((chat) => (
              <span key={chat.id} className="flex items-center gap-2 text-[13px] text-muted-foreground">
                <MessageSquare aria-hidden className="size-3.5 shrink-0" />
                <span className="truncate">{chat.title}</span>
              </span>
            ))}
          </span>
        ) : (
          <span className="mt-auto border-t border-border/60 pt-3 text-[12.5px] text-muted-foreground/80">{t.history.emptyProject}</span>
        )}
      </button>
    </li>
  );
}

function Empty({ text, action, onAction }: { readonly text: string; readonly action?: string; readonly onAction?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-border/80 bg-card/40 px-6 py-16 text-center">
      <span aria-hidden className="flex size-12 items-center justify-center rounded-2xl bg-[var(--brand-viper)]/10 text-[var(--brand-viper)]">
        <Folder className="size-6" />
      </span>
      <p className="max-w-sm text-[13.5px] text-muted-foreground">{text}</p>
      {action && onAction ? (
        <button type="button" onClick={onAction}
          className="mt-1 flex items-center gap-2 rounded-xl bg-foreground px-4 py-2 text-[13.5px] font-medium text-background outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring">
          <FolderPlus className="size-4" /> {action}
        </button>
      ) : null}
    </div>
  );
}
