"use client";

import * as React from "react";
import { X } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { cn } from "@/lib/utils";

/**
 * One window shape for the Skills and Plugins panels: same width and height, a fixed header (title, subtitle,
 * optional controls, close) and a scrolling body. Keeps both popups identical instead of each sizing itself.
 */
export function PanelDialog({ open, onClose, title, subtitle, controls, closeLabel = "Tutup", children }: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly subtitle?: string;
  /** Right side of the header, before the close button (tabs, actions). */
  readonly controls?: React.ReactNode;
  readonly closeLabel?: string;
  readonly children: React.ReactNode;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} closeLabel={closeLabel} bare
      className="h-[min(780px,calc(100dvh-2rem))] max-w-5xl gap-0 overflow-hidden p-0">
      <header className="flex shrink-0 items-center gap-3 border-b border-border/70 px-6 py-4">
        <div className="min-w-0 flex-1">
          <h2 tabIndex={-1} data-autofocus className="truncate text-[15px] font-semibold text-foreground outline-none">{title}</h2>
          {subtitle ? <p className="truncate text-[12.5px] text-muted-foreground">{subtitle}</p> : null}
        </div>
        {controls ? <div className="flex shrink-0 items-center gap-2">{controls}</div> : null}
        <button type="button" onClick={onClose} aria-label={closeLabel}
          className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          <X className="size-4" />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>
    </Modal>
  );
}

/** Small segmented control (macOS style) for switching views inside a panel header. */
export function Segmented<T extends string>({ value, options, onChange }: {
  readonly value: T;
  readonly options: readonly { readonly id: T; readonly label: React.ReactNode }[];
  readonly onChange: (value: T) => void;
}) {
  return (
    <div role="group" className="flex items-center rounded-lg bg-muted p-0.5">
      {options.map((option) => (
        <button key={option.id} type="button" aria-pressed={value === option.id} onClick={() => onChange(option.id)}
          className={cn("flex items-center gap-1 rounded-md px-2.5 py-1 text-[12.5px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
            value === option.id ? "bg-popover text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground")}>
          {option.label}
        </button>
      ))}
    </div>
  );
}
