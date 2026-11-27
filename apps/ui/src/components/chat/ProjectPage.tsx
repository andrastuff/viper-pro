"use client";

import * as React from "react";
import { ArrowUp, ChevronLeft, FolderOpen, MessageSquare, Plus } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { useSendOptions } from "@/lib/chat/use-send-options";
import { useI18n } from "@/lib/i18n";
import { PROJECTS_HOME, setOpenProject, setPendingProject, type Project } from "@/lib/projects";
import type { ConversationSummary } from "@/lib/chat/types";
import { cn } from "@/lib/utils";
import { useConversations } from "./use-conversations";

function relativeDay(updatedAt: number, locale: string): string {
  return new Date(updatedAt).toLocaleDateString(locale, { day: "numeric", month: "short" });
}

/** Page shown when a project is clicked in the sidebar: header, a composer that starts a chat inside it, and its chats. */
export function ProjectPage({ project, onSelect, onNewChat }: {
  readonly project: Project;
  readonly onSelect: (id: string) => void;
  readonly onNewChat: () => void;
}) {
  const { state, driver } = useChat();
  const { t, locale } = useI18n();
  const options = useSendOptions(false);
  const list = useConversations(driver, state.conversationId, state.status, true);
  const [text, setText] = React.useState("");
  const chats = React.useMemo(() => {
    const byId = new Map((list ?? []).map((item) => [item.id, item]));
    return project.conversationIds.map((id) => byId.get(id)).filter((item): item is ConversationSummary => item !== undefined)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [list, project.conversationIds]);

  const submit = () => {
    const prompt = text.trim();
    if (!prompt) return;
    setPendingProject(project.id);
    setOpenProject(null);
    driver.reset();
    void driver.send(prompt, options);
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-5 pb-10 pt-8">
        <button type="button" onClick={() => setOpenProject(PROJECTS_HOME)}
          className="-mb-3 flex w-fit items-center gap-1 rounded-md text-[13px] text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          <ChevronLeft className="size-4" /> {t.nav.projects}
        </button>
        <header className="flex items-center gap-3">
          <span aria-hidden className="flex size-11 items-center justify-center rounded-xl bg-[var(--brand-viper)]/12 text-[var(--brand-viper)]">
            <FolderOpen className="size-6" />
          </span>
          <div className="min-w-0">
            <h1 className="truncate text-xl font-semibold tracking-tight text-foreground">{project.name}</h1>
            <p className="text-[13px] text-muted-foreground">{chats.length} {t.history.projectPageChats.toLowerCase()}</p>
          </div>
        </header>

        <form onSubmit={(event) => { event.preventDefault(); submit(); }}
          className="relative rounded-2xl border border-border/80 bg-card shadow-xs transition-colors focus-within:border-[var(--brand-viper)]/50 focus-within:ring-2 focus-within:ring-[var(--brand-viper)]/15">
          <textarea value={text} onChange={(event) => setText(event.target.value)} rows={2} placeholder={t.history.projectPlaceholder}
            onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit(); } }}
            className="block w-full resize-none rounded-2xl bg-transparent px-4 pb-10 pt-3.5 text-[15px] text-foreground outline-none placeholder:text-muted-foreground" />
          <button type="submit" disabled={!text.trim()} aria-label={t.history.projectNewChat} title={t.history.projectNewChat}
            className={cn("absolute bottom-2.5 right-2.5 flex size-8 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring",
              text.trim() ? "gloss brand-gradient text-white" : "bg-muted text-muted-foreground")}>
            <ArrowUp className="size-4" />
          </button>
        </form>

        <section aria-label={t.history.projectPageChats}>
          <div className="mb-2 flex items-center justify-between px-1">
            <h2 className="text-[13px] font-medium text-muted-foreground">{t.history.projectPageChats}</h2>
            <button type="button" onClick={onNewChat}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-[12.5px] text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
              <Plus className="size-3.5" /> {t.history.projectNewChat}
            </button>
          </div>
          {chats.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border/80 px-6 py-10 text-center">
              <MessageSquare aria-hidden className="size-6 text-muted-foreground/70" />
              <p className="max-w-sm text-[13px] text-muted-foreground">{t.history.projectPageEmpty}</p>
            </div>
          ) : (
            <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/80 bg-card">
              {chats.map((chat) => (
                <li key={chat.id}>
                  <button type="button" onClick={() => onSelect(chat.id)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left outline-none transition-colors hover:bg-foreground/[0.035] focus-visible:bg-foreground/[0.05]">
                    <MessageSquare aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate text-[14px] text-foreground">{chat.title}</span>
                    <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">{relativeDay(chat.updatedAt, locale)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
