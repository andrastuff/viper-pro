"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { Button } from "./button";
import { cn } from "@/lib/utils";

export interface ModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly description?: string;
  readonly children?: React.ReactNode;
  readonly footer?: React.ReactNode;
  readonly className?: string;
  /** Label for the close button (i18n). */
  readonly closeLabel?: string;
  /** Children draw the whole panel (own header/close); the title stays as the accessible name only. */
  readonly bare?: boolean;
}

const emptySubscribe = () => () => {};
/** Open dialogs, innermost last: only the top one reacts to Escape/Tab (confirm inside settings). */
const stack: symbol[] = [];

/**
 * Dialog: portal, focus moves in and returns to the opener, Escape closes it. Escape is handled in the
 * capture phase and marked handled, so the embed bridge does not also close the whole panel.
 */
export function Modal({ open, onClose, title, description, children, footer, className, closeLabel = "Tutup", bare = false }: ModalProps) {
  const mounted = React.useSyncExternalStore(emptySubscribe, () => true, () => false);
  const panelRef = React.useRef<HTMLDivElement>(null);
  const titleId = React.useId();

  React.useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const id = Symbol("dialog");
    stack.push(id);
    const onKey = (event: KeyboardEvent) => {
      if (!isTopDialog(panelRef.current, id)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
      if (event.key === "Tab") trapFocus(event, panelRef.current);
    };
    window.addEventListener("keydown", onKey, true);
    panelRef.current?.querySelector<HTMLElement>("[data-autofocus], button, [href], input, select")?.focus();
    return () => {
      window.removeEventListener("keydown", onKey, true);
      stack.splice(stack.indexOf(id), 1);
      opener?.focus?.();
    };
  }, [open, onClose]);

  if (!open || !mounted) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 dark:bg-black/65 backdrop-blur-[2px] p-4 animate-in fade-in-0 duration-150"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cn("relative flex w-full max-w-md flex-col gap-4 rounded-[22px] border surface p-5 text-popover-foreground", className)}
      >
        {bare ? <h2 id={titleId} className="sr-only">{title}</h2> : <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <h2 id={titleId} className="text-base font-semibold leading-6">{title}</h2>
            {description ? <p className="text-sm leading-5 text-muted-foreground">{description}</p> : null}
          </div>
          <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label={closeLabel} className="-mr-1.5 -mt-1.5 size-8 shrink-0 text-muted-foreground">
            <X className="size-4" />
          </Button>
        </div>}
        {children}
        {footer ? <div className="flex items-center justify-end gap-2">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

/** The dialog holding focus handles keys; with focus outside every dialog, the last opened one does. */
function isTopDialog(panel: HTMLElement | null, id: symbol): boolean {
  const focused = document.activeElement;
  const holder = focused?.closest?.('[role="dialog"][aria-modal="true"]');
  if (holder) return holder === panel;
  return stack.at(-1) === id;
}

function trapFocus(event: KeyboardEvent, panel: HTMLElement | null): void {
  if (!panel) return;
  const items = [...panel.querySelectorAll<HTMLElement>("button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex='-1'])")];
  if (items.length === 0) return;
  const first = items[0]!; const last = items.at(-1)!;
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
}

export interface ConfirmModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onConfirm: () => void;
  readonly title: string;
  readonly description: string;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  readonly variant?: "destructive" | "default";
}

export function ConfirmModal({ open, onClose, onConfirm, title, description, confirmLabel, cancelLabel, variant = "destructive" }: ConfirmModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      closeLabel={cancelLabel}
      className="max-w-sm"
      footer={
        <>
          <Button type="button" variant="outline" size="sm" onClick={onClose} data-autofocus>{cancelLabel}</Button>
          <Button type="button" variant={variant === "destructive" ? "destructive" : "default"} size="sm" onClick={() => { onClose(); onConfirm(); }}>
            {confirmLabel}
          </Button>
        </>
      }
    />
  );
}
