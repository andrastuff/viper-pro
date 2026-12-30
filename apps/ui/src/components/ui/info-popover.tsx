"use client";

import * as React from "react";
import { Info, X } from "lucide-react";
import { cn } from "@/lib/utils";

export interface InfoPopoverProps {
  readonly title?: string;
  readonly description?: React.ReactNode;
  readonly children?: React.ReactNode;
  readonly label?: string;
  readonly align?: "start" | "center" | "end";
  readonly side?: "top" | "bottom";
  readonly className?: string;
  readonly icon?: React.ReactNode;
  readonly triggerClassName?: string;
  readonly panelClassName?: string;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
}

const ALIGN_CLASS = { start: "left-0", center: "left-1/2 -translate-x-1/2", end: "right-0" } as const;
const SIDE_CLASS = { top: "bottom-full mb-2", bottom: "top-full mt-2" } as const;

function useDismissPopover(open: boolean, rootRef: React.RefObject<HTMLSpanElement | null>, close: () => void) {
  React.useEffect(() => {
    if (!open) return;
    const dismissOnOutsideClick = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) close();
    };
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("pointerdown", dismissOnOutsideClick);
    document.addEventListener("keydown", dismissOnEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOnOutsideClick);
      document.removeEventListener("keydown", dismissOnEscape);
    };
  }, [close, open, rootRef]);
}

const EDGE_GAP = 8;
const MIN_HEIGHT = 240;

/** The panel hangs from its trigger, so near a window edge part of it can fall outside. Move it back, and let a tall one scroll. */
function useKeepInWindow(panelRef: React.RefObject<HTMLDivElement | null>, side: keyof typeof SIDE_CLASS) {
  React.useLayoutEffect(() => {
    const place = () => {
      const panel = panelRef.current;
      if (!panel) return;
      panel.style.transform = "";
      const { left, right, top } = panel.getBoundingClientRect();
      if (side === "bottom") panel.style.maxHeight = `${Math.max(MIN_HEIGHT, Math.floor(window.innerHeight - EDGE_GAP - top))}px`;
      const overRight = Math.min(0, document.documentElement.clientWidth - EDGE_GAP - right);
      // The left side wins when both do not fit: text starts there.
      const shift = Math.max(overRight, EDGE_GAP - left);
      const needed = left < EDGE_GAP || overRight < 0;
      if (needed) panel.style.transform = `translateX(${Math.round(shift)}px)`;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [panelRef, side]);
}

function PopoverPanel({ id, title, description, children, align, side, close, className }: {
  readonly id: string; readonly title?: string; readonly description?: React.ReactNode; readonly children?: React.ReactNode;
  readonly align: keyof typeof ALIGN_CLASS; readonly side: keyof typeof SIDE_CLASS; readonly close: () => void;
  readonly className?: string;
}) {
  const panelRef = React.useRef<HTMLDivElement>(null);
  useKeepInWindow(panelRef, side);
  return (
    <div ref={panelRef} id={id} role="dialog" aria-label={title ?? "Info"} className={cn("absolute z-50 w-72 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-border bg-popover p-3 text-left text-xs leading-relaxed text-popover-foreground shadow-lg", SIDE_CLASS[side], ALIGN_CLASS[align], className)}>
      <div className="flex items-start justify-between gap-2">
        {title ? <p className="font-semibold text-foreground">{title}</p> : <span />}
        <button type="button" aria-label="Close" onClick={close} className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"><X className="h-3 w-3" aria-hidden="true" /></button>
      </div>
      {description ? <p className={cn("text-muted-foreground", title && "mt-1")}>{description}</p> : null}
      {children ? <div className={cn("text-muted-foreground", (title || description) && "mt-1.5")}>{children}</div> : null}
    </div>
  );
}

export function InfoPopover({ title, description, children, label = "Info", align = "start", side = "bottom",
  className, icon, triggerClassName, panelClassName, open: controlledOpen, onOpenChange }: InfoPopoverProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = React.useCallback((next: boolean) => {
    if (controlledOpen === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  }, [controlledOpen, onOpenChange]);
  const rootRef = React.useRef<HTMLSpanElement>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const panelId = React.useId();
  const close = React.useCallback(() => {
    if (rootRef.current?.contains(document.activeElement)) triggerRef.current?.focus();
    setOpen(false);
  }, [setOpen]);
  useDismissPopover(open, rootRef, close);
  return (
    <span ref={rootRef} className={cn("relative inline-flex items-center align-middle", className)}>
      <button ref={triggerRef} type="button" title={label} aria-label={label} aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => setOpen(!open)} className={cn("inline-flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", open && "bg-muted text-foreground", triggerClassName)}>
        {icon ?? <Info className="h-3.5 w-3.5" aria-hidden="true" />}
      </button>
      {open ? <PopoverPanel id={panelId} title={title} description={description} align={align} side={side} close={close} className={panelClassName}>{children}</PopoverPanel> : null}
    </span>
  );
}
