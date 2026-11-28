"use client";

import * as React from "react";
import {
  Activity,
  Bot,
  GitFork,
  HelpCircle,
  Plus,
  Puzzle,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  Zap,
  Code2,
  Terminal,
  CheckCircle2,
  ListTodo,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import type { SlashCommand } from "./slash-commands";

const ICONS: Record<SlashCommand["iconName"], React.ReactNode> = {
  activity: <Activity className="size-4 text-[var(--brand-viper)]" />,
  plus: <Plus className="size-4 text-emerald-500" />,
  trash: <Trash2 className="size-4 text-rose-500" />,
  sparkles: <Sparkles className="size-4 text-amber-500" />,
  puzzle: <Puzzle className="size-4 text-indigo-500" />,
  bot: <Bot className="size-4 text-sky-500" />,
  zap: <Zap className="size-4 text-amber-500" />,
  shield: <ShieldCheck className="size-4 text-emerald-500" />,
  help: <HelpCircle className="size-4 text-blue-500" />,
  gitfork: <GitFork className="size-4 text-[var(--brand-viper)]" />,
  users: <Users className="size-4 text-sky-500" />,
  code: <Code2 className="size-4 text-[var(--brand-viper)]" />,
  terminal: <Terminal className="size-4 text-emerald-500" />,
  check: <CheckCircle2 className="size-4 text-emerald-500" />,
  listtodo: <ListTodo className="size-4 text-[var(--brand-viper)]" />,
};

interface SlashCommandPopupProps {
  readonly commands: readonly SlashCommand[];
  readonly selectedIndex: number;
  readonly onSelect: (command: SlashCommand) => void;
  readonly onHover: (index: number) => void;
}

function SlashCommandItem({
  cmd,
  isSelected,
  onSelect,
  onHover,
  isEn = false,
}: {
  readonly cmd: SlashCommand;
  readonly isSelected: boolean;
  readonly onSelect: () => void;
  readonly onHover: () => void;
  readonly isEn?: boolean;
}) {
  const displayLabel = isEn ? (cmd.labelEn ?? cmd.label) : cmd.label;
  const displayDesc = isEn ? (cmd.descriptionEn ?? cmd.description) : cmd.description;
  return (
    <button
      type="button"
      role="option"
      aria-selected={isSelected}
      onClick={onSelect}
      onMouseEnter={onHover}
      className={cn(
        "flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm outline-none transition-colors",
        isSelected
          ? "bg-[var(--brand-viper)]/10 text-foreground font-medium ring-1 ring-[var(--brand-viper)]/25"
          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
      )}
    >
      <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-background shadow-xs ring-1 ring-border/50">
        {ICONS[cmd.iconName]}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-foreground tracking-tight">{cmd.name}</span>
          <span className="text-xs text-muted-foreground">·</span>
          <span className="text-xs text-muted-foreground truncate font-normal">{displayLabel}</span>
        </div>
        <p className="text-[11.5px] leading-tight text-muted-foreground/90 truncate mt-0.5">
          {displayDesc}
        </p>
      </div>
    </button>
  );
}

export function SlashCommandPopup({
  commands,
  selectedIndex,
  onSelect,
  onHover,
}: SlashCommandPopupProps) {
  const { locale } = useI18n();
  const isEn = locale === "en";
  const listRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const el = listRef.current?.children[selectedIndex] as HTMLElement | undefined;
    el?.scrollIntoView?.({ block: "nearest" });
  }, [selectedIndex]);

  if (commands.length === 0) return null;

  return (
    <div
      ref={listRef}
      className={cn(
        "absolute bottom-full left-0 mb-2 z-50 w-full max-w-md overflow-hidden rounded-2xl border border-border/80",
        "bg-background/95 p-1.5 shadow-xl backdrop-blur-md dark:bg-muted/95",
        "animate-in fade-in-0 zoom-in-95 duration-100",
      )}
      role="listbox"
      aria-label={isEn ? "Slash commands list" : "Daftar perintah slash"}
    >
      <div className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground border-b border-border/50 mb-1 flex items-center justify-between">
        <span>{isEn ? "Available Commands" : "Perintah Tersedia"}</span>
        <span className="text-[10px] font-normal lowercase tracking-normal text-muted-foreground/80">
          {isEn ? "Use ↑ ↓ then Enter" : "Gunakan ↑ ↓ lalu Enter"}
        </span>
      </div>
      <div className="max-h-60 overflow-y-auto space-y-0.5">
        {commands.map((cmd, index) => (
          <SlashCommandItem
            key={cmd.id}
            cmd={cmd}
            isSelected={index === selectedIndex}
            onSelect={() => onSelect(cmd)}
            onHover={() => onHover(index)}
            isEn={isEn}
          />
        ))}
      </div>
    </div>
  );
}
