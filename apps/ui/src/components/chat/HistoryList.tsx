"use client";

import * as React from "react";
import { MessageSquare, MoreHorizontal, Pencil, Pin, PinOff, Search, Trash2 } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import { togglePinned, usePrefs } from "@/lib/prefs";
import type { ConversationSummary } from "@/lib/chat/types";
import { ConfirmModal } from "@/components/ui/modal";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { cn } from "@/lib/utils";
import { groupConversations, refreshHistory, useConversationPages } from "./use-conversations";

export interface HistoryListProps {
  readonly onSelect: (id: string) => void;
  /** Called after the active conversation was deleted (the screen goes back to a new chat). */
  readonly onActiveDeleted?: () => void;
  readonly enabled?: boolean;
}

/** Search box + conversation history grouped by recency, pinned on top. Row: title; options on hover/focus. */
export function HistoryList({ onSelect, onActiveDeleted, enabled = true }: HistoryListProps) {
  const { state, driver } = useChat();
  const { t } = useI18n();
  const { pinned } = usePrefs();
  const { list, hasMore, stalled, loadMore } = useConversationPages(driver, state.conversationId, state.status, enabled);
  const [deleting, setDeleting] = React.useState<ConversationSummary | null>(null);
  const [query, setQuery] = React.useState("");

  const confirmDelete = async () => {
    if (!deleting) return;
    const wasActive = deleting.id === state.conversationId;
    await driver.deleteConversation(deleting.id);
    if (pinned.includes(deleting.id)) togglePinned(deleting.id);
    refreshHistory();
    if (wasActive && driver.getState().conversationId === null) onActiveDeleted?.();
  };

  if (list === null) return <HistorySkeleton />;
  if (list.length === 0) return <p className="px-3 py-2 text-xs text-muted-foreground">{t.history.empty}</p>;

  const needle = query.trim().toLocaleLowerCase();
  const shown = needle === "" ? list : list.filter((item) => item.title.toLocaleLowerCase().includes(needle));
  const labels = { waiting: t.history.waiting, pinned: t.history.pinned, today: t.history.today, week: t.history.week, older: t.history.older };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-1 pb-5 shrink-0">
        <SearchBox value={query} onChange={setQuery} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-2">
        <nav aria-label={t.history.title} className="flex flex-col gap-5">
          {shown.length === 0 ? <p className="px-3 text-xs text-muted-foreground">{t.history.noResults}</p> : null}
          {groupConversations(shown, pinned).map((group) => (
            <section key={group.key} aria-label={labels[group.key]}>
              <h3 className="px-3 pb-1.5 text-xs font-medium tracking-wide text-muted-foreground">{labels[group.key]}</h3>
              <ul className="flex flex-col gap-0.5">
                {group.items.map((item) => (
                  <HistoryRow key={item.id} item={item} active={item.id === state.conversationId} pinned={pinned.includes(item.id)}
                    onSelect={() => onSelect(item.id)} onDelete={() => setDeleting(item)}
                    onRename={(title) => void driver.renameConversation(item.id, title)} />
                ))}
              </ul>
            </section>
          ))}
          {hasMore ? <LoadMore key={list.length} auto={!stalled} label={t.history.loadMore} onVisible={() => void loadMore()} /> : null}
        </nav>
      </div>
      <ConfirmModal open={deleting !== null} onClose={() => setDeleting(null)} onConfirm={() => void confirmDelete()}
        title={t.history.deleteTitle} description={t.history.deleteDesc(deleting?.title ?? "")}
        confirmLabel={t.common.delete} cancelLabel={t.common.cancel} />
    </div>
  );
}

/** End of the loaded history: loads the next page when scrolled near (re-armed per page by its key); also a button. */
function LoadMore({ auto, label, onVisible }: { readonly auto: boolean; readonly label: string; readonly onVisible: () => void }) {
  const ref = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    const node = ref.current;
    if (!auto || !node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) onVisible(); }, { rootMargin: "200px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [auto, onVisible]);
  return (
    <button ref={ref} type="button" onClick={onVisible}
      className="mx-3 rounded-md py-1 text-left text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
      {label}
    </button>
  );
}

function SearchBox({ value, onChange }: { readonly value: string; readonly onChange: (value: string) => void }) {
  const { t } = useI18n();
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    const handler = () => {
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    window.addEventListener("viper:focus-search", handler);
    return () => window.removeEventListener("viper:focus-search", handler);
  }, []);

  return (
    <form
      role="search"
      onSubmit={(event) => event.preventDefault()}
      autoComplete="off"
      className="flex items-center gap-2 rounded-xl border border-border/70 bg-background/70 px-2.5 shadow-2xs transition-all focus-within:border-[var(--brand-viper)]/60 focus-within:bg-background focus-within:ring-2 focus-within:ring-[var(--brand-viper)]/15"
    >
      <Search className="size-3.5 shrink-0 text-muted-foreground" />
      <label htmlFor="history-search-input" className="sr-only">{t.history.search}</label>
      <input
        ref={inputRef}
        id="history-search-input"
        type="search"
        name="q"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={t.history.search}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        data-1p-ignore="true"
        data-lpignore="true"
        data-form-type="other"
        onKeyDown={(event) => { if (event.key === "Escape" && value !== "") { event.preventDefault(); event.stopPropagation(); onChange(""); } }}
        className="h-9 min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
      />
      {!value && <kbd aria-hidden className="hidden rounded-md border border-border px-1.5 py-0.5 font-sans text-[10px] font-medium text-muted-foreground md:block">Ctrl K</kbd>}
    </form>
  );
}

// Literal class strings (Tailwind only generates classes it can read in the source).
const FADE_ACTIVE = "[mask-image:linear-gradient(to_right,#000_calc(100%-3rem),transparent_calc(100%-1.25rem))]";
const FADE_IDLE = "[mask-image:linear-gradient(to_right,#000_calc(100%-1.5rem),transparent)] "
  + "group-hover:[mask-image:linear-gradient(to_right,#000_calc(100%-3rem),transparent_calc(100%-1.25rem))] "
  + "group-focus-within:[mask-image:linear-gradient(to_right,#000_calc(100%-3rem),transparent_calc(100%-1.25rem))]";

function HistoryRow({ item, active, pinned, onSelect, onDelete, onRename }: {
  readonly item: ConversationSummary;
  readonly active: boolean;
  readonly pinned: boolean;
  readonly onSelect: () => void;
  readonly onDelete: () => void;
  readonly onRename: (title: string) => void;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = React.useState(false);
  if (editing) {
    return <RenameRow title={item.title} onDone={(title) => { setEditing(false); if (title && title !== item.title) onRename(title); }} />;
  }
  return (
    <li className={cn("group relative flex items-center rounded-xl transition-colors",
      active ? "bg-brand-viper/10 font-medium text-brand-viper" : "text-foreground/80 hover:bg-accent hover:text-foreground")}>
      <button type="button" onClick={onSelect} aria-current={active ? "page" : undefined}
        className={cn("min-w-0 flex-1 overflow-hidden rounded-xl py-2 pr-2 text-left text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring pl-3")}>
        <span className={cn("flex items-center gap-2.5 whitespace-nowrap", active ? FADE_ACTIVE : FADE_IDLE)}>
          <MessageSquare aria-hidden className={cn("size-3.5 shrink-0", !active && "text-muted-foreground")} />
          {item.waiting ? <span role="img" aria-label={t.history.waiting} title={t.history.waiting}
            className="size-1.5 shrink-0 rounded-full bg-[var(--brand-viper)]" /> : null}
          <span className="min-w-0 overflow-hidden">{item.title}</span>
        </span>
      </button>
      <Menu align="end" wrapperClassName="absolute right-1"
        trigger={({ toggle, open, ref, ...aria }) => (
          <button ref={ref} type="button" onClick={toggle} aria-label={`${t.history.options}: ${item.title}`} {...aria}
            className={cn("flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground hover:shadow-xs",
              "focus-visible:opacity-100 group-hover:opacity-100", open || active ? "opacity-100" : "opacity-0")}>
            <MoreHorizontal className="size-3.5" />
          </button>
        )}>
        <MenuItem icon={<Pencil />} onSelect={() => setEditing(true)}>{t.history.rename}</MenuItem>
        <MenuItem icon={pinned ? <PinOff /> : <Pin />} onSelect={() => togglePinned(item.id)}>{pinned ? t.history.unpin : t.history.pin}</MenuItem>
        <MenuSeparator />
        <MenuItem icon={<Trash2 />} destructive onSelect={onDelete}>{t.history.delete}</MenuItem>
      </Menu>
    </li>
  );
}

/** Inline rename: Enter or leaving the field saves, Escape cancels (and does not close the panel). */
function RenameRow({ title, onDone }: { readonly title: string; readonly onDone: (title: string | null) => void }) {
  const { t } = useI18n();
  const [value, setValue] = React.useState(title);
  const done = React.useRef(false);
  const finish = (result: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(result === null ? null : result.trim());
  };
  return (
    <li className="rounded-xl bg-accent px-1.5 py-1">
      <input autoFocus value={value} maxLength={200} aria-label={t.history.rename}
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

function HistorySkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-2 px-3 py-1">
      {[70, 55, 80, 45].map((width) => <div key={width} className="h-4 animate-pulse rounded bg-muted" style={{ width: `${width}%` }} />)}
    </div>
  );
}
