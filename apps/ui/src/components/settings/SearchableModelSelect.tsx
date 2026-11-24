"use client";

import * as React from "react";
import { Check, ChevronDown, Plus, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";

export interface ModelOption {
  readonly value: string;
  readonly label: string;
  readonly badge?: string;
}

export interface SearchableModelSelectProps {
  readonly label: string;
  readonly value: string;
  readonly options: readonly ModelOption[];
  readonly onChange: (value: string) => void;
  readonly placeholder?: string;
  readonly searchPlaceholder?: string;
}

export function SearchableModelSelect({
  label, value, options, onChange,
  placeholder = "Pilih model...",
  searchPlaceholder = "Cari model (misal: flash, plus, max)...",
}: SearchableModelSelectProps) {
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const containerRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const selected = options.find((o) => o.value === value);

  usePopoverDismiss(open, () => setOpen(false), containerRef, inputRef);

  const query = search.trim().toLowerCase();
  const filtered = query
    ? options.filter((o) => o.label.toLowerCase().includes(query) || o.value.toLowerCase().includes(query))
    : options;
  const exactMatch = options.some((o) => o.value.toLowerCase() === query);
  const customQuery = query.length > 0 && !exactMatch ? search.trim() : undefined;

  const onSelect = (val: string) => { onChange(val); setOpen(false); setSearch(""); };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (filtered[0]) onSelect(filtered[0].value);
      else if (customQuery) onSelect(customQuery);
    }
  };

  return (
    <div className="space-y-1.5" ref={containerRef}>
      <label className="block text-xs font-medium tracking-wide text-foreground/80">{label}</label>
      <div className="relative">
        <TriggerButton open={open} onToggle={() => { setOpen(p => !p); setSearch(""); }} label={selected?.label ?? value ?? placeholder} />
        {open ? (
          <div className="absolute left-0 top-full z-50 mt-1.5 w-full min-w-[280px] rounded-xl border border-border bg-card p-2 shadow-2xl backdrop-blur-xl">
            <SearchInput ref={inputRef} search={search} onSearch={setSearch} onKeyDown={onKeyDown} placeholder={searchPlaceholder} count={filtered.length} query={query} />
            <OptionList items={filtered} selectedValue={value} onSelect={onSelect} customQuery={customQuery} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function usePopoverDismiss(
  open: boolean, onDismiss: () => void,
  containerRef: React.RefObject<HTMLDivElement | null>,
  inputRef: React.RefObject<HTMLInputElement | null>,
) {
  React.useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) onDismiss();
    };
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === "Escape") onDismiss(); };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    inputRef.current?.focus();
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onDismiss, containerRef, inputRef]);
}

function TriggerButton({ open, onToggle, label }: { readonly open: boolean; readonly onToggle: () => void; readonly label: string }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-haspopup="listbox"
      className={cn(
        "flex h-9 w-full items-center justify-between rounded-xl border border-input bg-background/80 px-3 py-1.5 text-xs text-foreground outline-none transition hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring",
        open && "border-ring ring-1 ring-ring",
      )}
    >
      <span className="truncate font-medium">{label}</span>
      <ChevronDown className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
    </button>
  );
}

const SearchInput = React.forwardRef<HTMLInputElement, {
  readonly search: string; readonly onSearch: (val: string) => void; readonly onKeyDown?: (e: React.KeyboardEvent) => void;
  readonly placeholder: string; readonly count: number; readonly query: string;
}>(function SearchInput({ search, onSearch, onKeyDown, placeholder, count, query }, ref) {
  return (
    <>
      <div className="relative mb-2">
        <Search className="absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
        <input
          ref={ref}
          type="text"
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          className="w-full rounded-lg border border-border bg-background/90 py-1.5 pl-8 pr-7 text-xs text-foreground outline-none placeholder:text-muted-foreground focus:border-ring focus:ring-1 focus:ring-ring"
        />
        {search ? (
          <button type="button" onClick={() => onSearch("")} className="absolute right-2 top-2 text-muted-foreground hover:text-foreground">
            <X className="size-3.5" />
          </button>
        ) : null}
      </div>
      <div className="mb-1 flex items-center justify-between px-1 text-[10px] text-muted-foreground">
        <span>{count} model tersedia</span>
        {query ? <span>Filter: &quot;{query}&quot;</span> : null}
      </div>
    </>
  );
});

function CustomOptionItem({ query, onSelect }: { readonly query: string; readonly onSelect: () => void }) {
  return (
    <div className="mb-1.5 border-b border-border/40 pb-1.5">
      <button
        type="button"
        onClick={onSelect}
        className="flex w-full items-center gap-2 rounded-lg border border-dashed border-[var(--brand-viper)]/40 bg-[var(--brand-viper)]/5 px-2.5 py-1.5 text-left text-xs font-medium text-[var(--brand-viper)] transition hover:bg-[var(--brand-viper)]/10"
      >
        <Plus className="size-3.5 shrink-0" />
        <span className="truncate">Gunakan model kustom: &quot;{query}&quot;</span>
      </button>
    </div>
  );
}

function OptionList({ items, selectedValue, onSelect, customQuery }: {
  readonly items: readonly ModelOption[]; readonly selectedValue: string; readonly onSelect: (val: string) => void;
  readonly customQuery?: string;
}) {
  if (items.length === 0 && !customQuery) {
    return <div className="p-3 text-center text-xs text-muted-foreground">Tidak ada model yang cocok</div>;
  }
  return (
    <div className="max-h-56 overflow-y-auto space-y-0.5 pr-0.5">
      {customQuery ? <CustomOptionItem query={customQuery} onSelect={() => onSelect(customQuery)} /> : null}
      <ul role="listbox" className="space-y-0.5">
        {items.map((item) => (
          <OptionItem key={item.value} item={item} isSelected={item.value === selectedValue} onSelect={() => onSelect(item.value)} />
        ))}
      </ul>
    </div>
  );
}

function OptionItem({ item, isSelected, onSelect }: { readonly item: ModelOption; readonly isSelected: boolean; readonly onSelect: () => void }) {
  return (
    <li role="option" aria-selected={isSelected}>
      <button
        type="button"
        onClick={onSelect}
        className={cn(
          "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition outline-none",
          isSelected ? "bg-[var(--brand-viper)]/15 font-semibold text-foreground" : "hover:bg-muted text-foreground/90",
        )}
      >
        <span className="truncate">{item.label}</span>
        {isSelected ? <Check className="size-3.5 shrink-0 text-[var(--brand-viper)]" /> : null}
      </button>
    </li>
  );
}
